import { GoogleGenAI, Type } from '@google/genai';
import type { Request, Response } from 'express';
import type {
  OHLCVCandle,
  OptimizerBenchmarkReport,
  WalkForwardAiAuditResponse,
} from '../../../types/terminal.ts';

export function readCustomCandles(input: unknown): OHLCVCandle[] | undefined {
  const rawCustom = Array.isArray(input) ? input : null;
  let validCustomCandles: OHLCVCandle[] | undefined;
  if (rawCustom && rawCustom.length >= 10) {
    validCustomCandles = rawCustom
      .slice(-2500)
      .map((c: any) => ({
        time: Number(c.time),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume) || 0,
      }))
      .filter(
        (c: OHLCVCandle) =>
          Number.isFinite(c.time) &&
          Number.isFinite(c.open) &&
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          Number.isFinite(c.close) &&
          c.close > 0
      );
    if (validCustomCandles.length < 10) {
      validCustomCandles = undefined;
    }
  }
  return validCustomCandles;
}

export async function handleWalkForwardAudit(req: Request, res: Response): Promise<void> {
  try {
    const report = req.body?.report as OptimizerBenchmarkReport;
    const requestedModel =
      req.body?.model === 'gemini-4-neon' ? 'gemini-4-neon' : 'gemini-4-hydrogen';
    if (!report || !Array.isArray(report.algoResults) || report.algoResults.length === 0) {
      res.status(400).json({
        success: false,
        error: 'Kein gültiger OptimizerBenchmarkReport für die Diagnose übergeben.',
      });
      return;
    }

    const winnerAlgoResult =
      report.algoResults.find((a) => a.name === report.winnerAlgo) || report.algoResults[0];
    const esgWf = report.walkForwardByAlgo?.ESG;
    const gaWf = report.walkForwardByAlgo?.GA;
    const primaryWf = esgWf || gaWf;
    const avgOverfitDelta = primaryWf?.avgOverfitDelta ?? 0;
    const avgOosSharpe = primaryWf?.avgOosSharpe ?? 0;
    const pctValid = primaryWf?.pctValidWindows ?? 0;
    const oosStd = primaryWf?.oosStabilityStd ?? 0;

    const buildDeterministicAudit = (): WalkForwardAiAuditResponse => {
      const overfittingRisk: 'LOW' | 'MEDIUM' | 'HIGH' =
        avgOverfitDelta > 1.2 || pctValid < 45
          ? 'HIGH'
          : avgOverfitDelta > 0.5 || pctValid < 70
          ? 'MEDIUM'
          : 'LOW';

      const robustnessBase =
        55 +
        (pctValid - 50) * 0.45 +
        Math.max(-25, Math.min(20, avgOosSharpe * 8)) -
        Math.min(25, Math.max(0, avgOverfitDelta) * 12) -
        Math.min(15, oosStd * 6);
      const robustnessScore = Math.round(Math.max(5, Math.min(98, robustnessBase)));

      const warnings: string[] = [];
      if (!report.slFirstStrictMode) {
        warnings.push(
          'SL-First Strict Intrabar-Modus war deaktiviert — mögliche Optimismus-Verzerrung bei engen SL-TP-Kollisionen.'
        );
      }
      if (avgOverfitDelta > 0.8) {
        warnings.push(
          `Deutlicher In-Sample-zu-OOS Abfall (${avgOverfitDelta.toFixed(2)} Sharpe Delta): Risiko von Parameter-Overfitting.`
        );
      }
      if (winnerAlgoResult.bestTradesCount < 15) {
        warnings.push(
          `Nur ${winnerAlgoResult.bestTradesCount} Trades beim Gewinner ${winnerAlgoResult.name} — statistische Stichprobe erweitern (mehr Bars oder geringerer Confidence-Filter).`
        );
      }
      if (pctValid < 60) {
        warnings.push(
          `Nur ${pctValid.toFixed(0)}% der Walk-Forward OOS-Fenster waren profitabel — Strategie reagiert regime-sensitiv.`
        );
      }
      if (warnings.length === 0) {
        warnings.push(
          'Keine kritischen Overfitting-Signale erkannt; OOS-Fenster zeigen konsistente Stabilität.'
        );
      }

      const recommendations: string[] = [
        `Gewinner ${winnerAlgoResult.name} (Sharpe ${winnerAlgoResult.bestSharpe.toFixed(2)}, PER ${winnerAlgoResult.bestPerPct.toFixed(1)}%) im Backtest-Studio mit mindestens 500+ Kerzen verifizieren.`,
        overfittingRisk === 'HIGH'
          ? 'Suchraum verengen und TP/SL auf benachbartes Plateau aus der 8x9-Heatmap statt auf einen isolierten Peak setzen.'
          : 'Gewinner-Parameter übernehmen und 10.000x Monte-Carlo P95-Drawdown gegen das $50 Hard-Guard Budget prüfen.',
      ];

      return {
        summary: `Quant-Diagnose (${report.symbol} ${report.timeframe}): ${winnerAlgoResult.name} führt mit Sharpe ${winnerAlgoResult.bestSharpe.toFixed(2)} und PER ${winnerAlgoResult.bestPerPct.toFixed(1)}%. OOS-Validierung erreicht ${pctValid.toFixed(0)}% valide Fenster bei einem Overfitting-Delta von ${avgOverfitDelta.toFixed(2)}.`,
        overfittingRisk,
        robustnessScore,
        warnings,
        recommendations,
        recommendedParamsNote: `SL ${winnerAlgoResult.bestParams.slAtrMult}x ATR · TP ${winnerAlgoResult.bestParams.tpRMultiple}R · MinConf ${winnerAlgoResult.bestParams.minConfidenceScore} · Vol ${winnerAlgoResult.bestParams.volumeMultiplier}x · FastRSI ${winnerAlgoResult.bestParams.rsiFastPeriod}`,
        generatedBy: 'deterministic',
      };
    };

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.json({ success: true, audit: buildDeterministicAudit() });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const compactContext = {
        strategy: report.strategyName,
        symbol: report.symbol,
        timeframe: report.timeframe,
        candlesCount: report.candlesCount,
        slFirstStrictMode: report.slFirstStrictMode,
        winnerAlgo: report.winnerAlgo,
        algoSummary: report.algoResults.map((a) => ({
          name: a.name,
          sharpe: a.bestSharpe,
          netReturnPct: a.bestNetReturnPct,
          perPct: a.bestPerPct,
          winRatePct: a.bestWinRatePct,
          maxDdPct: a.bestMaxDrawdownPct,
          trades: a.bestTradesCount,
          params: a.bestParams,
          elapsedMs: a.elapsedMs,
        })),
        walkForward: {
          ESG: esgWf
            ? {
                avgTrainSharpe: esgWf.avgTrainSharpe,
                avgOosSharpe: esgWf.avgOosSharpe,
                avgOverfitDelta: esgWf.avgOverfitDelta,
                oosStabilityStd: esgWf.oosStabilityStd,
                pctValidWindows: esgWf.pctValidWindows,
              }
            : null,
          GA: gaWf
            ? {
                avgTrainSharpe: gaWf.avgTrainSharpe,
                avgOosSharpe: gaWf.avgOosSharpe,
                avgOverfitDelta: gaWf.avgOverfitDelta,
                oosStabilityStd: gaWf.oosStabilityStd,
                pctValidWindows: gaWf.pctValidWindows,
              }
            : null,
        },
      };

      const aiResponse = await ai.models.generateContent({
        model: requestedModel,
        contents: `Analysiere als institutioneller Quant-Risk-Auditor diesen Optimizer- und Walk-Forward-Bericht (SL-First Intrabar Realism). Antworte strikt auf Deutsch, präzise und nüchtern ohne Fülltext.\n\nDaten:\n${JSON.stringify(compactContext)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              overfittingRisk: { type: Type.STRING, enum: ['LOW', 'MEDIUM', 'HIGH'] },
              robustnessScore: { type: Type.NUMBER },
              warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendedParamsNote: { type: Type.STRING },
            },
            required: [
              'summary',
              'overfittingRisk',
              'robustnessScore',
              'warnings',
              'recommendations',
              'recommendedParamsNote',
            ],
          },
        },
      });

      const parsed = JSON.parse(aiResponse.text || '{}');
      const audit: WalkForwardAiAuditResponse = {
        summary: String(parsed.summary || buildDeterministicAudit().summary),
        overfittingRisk:
          parsed.overfittingRisk === 'LOW' || parsed.overfittingRisk === 'HIGH'
            ? parsed.overfittingRisk
            : 'MEDIUM',
        robustnessScore: Math.round(
          Math.max(1, Math.min(100, Number(parsed.robustnessScore) || 60))
        ),
        warnings: Array.isArray(parsed.warnings)
          ? parsed.warnings.map((w: any) => String(w)).slice(0, 5)
          : [],
        recommendations: Array.isArray(parsed.recommendations)
          ? parsed.recommendations.map((r: any) => String(r)).slice(0, 5)
          : [],
        recommendedParamsNote: String(
          parsed.recommendedParamsNote || buildDeterministicAudit().recommendedParamsNote
        ),
        generatedBy: 'gemini',
        modelUsed: requestedModel,
      };
      res.json({ success: true, audit });
    } catch {
      res.json({ success: true, audit: buildDeterministicAudit() });
    }
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Walk-Forward Diagnose fehlgeschlagen.',
    });
  }
}
