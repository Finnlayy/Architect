import React, { useRef, useState } from 'react';
import {
  ExitModeId,
  OHLCVCandle,
  StrategyDefinition,
  TimeframeId,
  TradeDirectionMode,
  BacktestResult,
} from '../types/terminal';
import { parseCsvOhlcvCandles } from '../engine/quantStrategyEngine';
import { exportStrategyAndResultToJson } from '../services/terminalClient';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FileSpreadsheet,
  Play,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

const TIMEFRAMES: TimeframeId[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

interface StrategySetupPanelProps {
  strategies: StrategyDefinition[];
  activeStrategy: StrategyDefinition;
  backtestResult: BacktestResult | null;
  paperCash: number;
  paperInitialBalance: number;
  isJobRunning: boolean;
  validationError: string | null;
  customCsvCandles: { fileName: string; candles: OHLCVCandle[] } | null;
  onSelectStrategy: (strategy: StrategyDefinition) => void;
  onUpdateStrategy: (strategy: StrategyDefinition) => void;
  onCreateNewStrategy: () => void;
  onSaveStrategy: () => void;
  onDeleteStrategy: () => void;
  onImportStrategyJson: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onApplyCapitalToBook: () => void;
  onRunBacktest: (strategy: StrategyDefinition) => void;
  onCancelJob: () => void;
  onSetCustomCsvCandles: (payload: { fileName: string; candles: OHLCVCandle[] } | null) => void;
  onCsvError?: (msg: string) => void;
  onOpenOptimizer?: () => void;
}

export const StrategySetupPanel: React.FC<StrategySetupPanelProps> = ({
  strategies,
  activeStrategy,
  backtestResult,
  paperCash,
  paperInitialBalance,
  isJobRunning,
  validationError,
  customCsvCandles,
  onSelectStrategy,
  onUpdateStrategy,
  onCreateNewStrategy,
  onSaveStrategy,
  onDeleteStrategy,
  onImportStrategyJson,
  onApplyCapitalToBook,
  onRunBacktest,
  onCancelJob,
  onSetCustomCsvCandles,
  onCsvError,
  onOpenOptimizer,
}) => {
  const [showAdvancedParams, setShowAdvancedParams] = useState<boolean>(true);
  const [csvWarning, setCsvWarning] = useState<string | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  const updateAdv = (patch: Partial<StrategyDefinition['advanced']>) => {
    onUpdateStrategy({
      ...activeStrategy,
      advanced: {
        ...activeStrategy.advanced,
        ...patch,
      },
    });
  };

  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = String(ev.target?.result || '');
        const parsed = parseCsvOhlcvCandles(text);
        setCsvWarning(parsed.warnings.length > 0 ? parsed.warnings[0] : null);
        onSetCustomCsvCandles({
          fileName: file.name,
          candles: parsed.candles,
        });
      } catch (err: any) {
        const msg = err?.message || 'CSV-Datei konnte nicht geparst werden.';
        setCsvWarning(msg);
        onCsvError?.(msg);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 text-xs bg-[#0C1017]">
      {/* 1. Strategy Management & Presets */}
      <div className="bg-[#07090E] border border-[#1B2230] p-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#8B95A5]">
            STRATEGIE-VORLAGE / SPEICHER
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onCreateNewStrategy}
              title="Neue Strategie erstellen"
              className="p-1 bg-[#0C1017] border border-[#1B2230] text-[#00E5FF] hover:border-[#00E5FF]"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={onSaveStrategy}
              title="Aktuelle Strategie persistent speichern"
              className="p-1 bg-[#0C1017] border border-[#1B2230] text-[#089981] hover:border-[#089981]"
            >
              <Save className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => jsonFileInputRef.current?.click()}
              title="Strategie aus JSON-Datei importieren"
              className="p-1 bg-[#0C1017] border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]"
            >
              <Upload className="w-3 h-3" />
            </button>
            <input
              ref={jsonFileInputRef}
              type="file"
              accept=".json"
              onChange={onImportStrategyJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => exportStrategyAndResultToJson(activeStrategy, backtestResult)}
              title="Strategie & Ergebnisse als JSON exportieren"
              className="p-1 bg-[#0C1017] border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]"
            >
              <Download className="w-3 h-3" />
            </button>
            {strategies.length > 1 && (
              <button
                type="button"
                onClick={onDeleteStrategy}
                title="Strategie löschen"
                className="p-1 bg-[#0C1017] border border-[#1B2230] text-[#F23645] hover:border-[#F23645]"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <select
          aria-label="Gespeicherte Strategie auswählen"
          value={activeStrategy.id}
          onChange={(e) => {
            const found = strategies.find((s) => s.id === e.target.value);
            if (found) onSelectStrategy(found);
          }}
          className="w-full bg-[#0C1017] border border-[#1B2230] text-[#E6EDF3] px-2 py-1.5 text-xs font-semibold focus:outline-none focus:border-[#00E5FF]"
        >
          {strategies.map((s) => {
            const displaySymbol = s.id === activeStrategy.id ? activeStrategy.symbol : s.symbol;
            const displayTimeframe =
              s.id === activeStrategy.id ? activeStrategy.timeframe : s.timeframe;
            return (
              <option key={s.id} value={s.id}>
                {s.name} ({displaySymbol} · {displayTimeframe})
              </option>
            );
          })}
        </select>

        <div className="grid grid-cols-1 gap-1.5">
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Strategiename</label>
            <input
              type="text"
              value={activeStrategy.name}
              onChange={(e) => onUpdateStrategy({ ...activeStrategy, name: e.target.value })}
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
            />
          </div>
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">
              Quant-Logik / Setup-Beschreibung
            </label>
            <input
              type="text"
              value={activeStrategy.idea}
              onChange={(e) => onUpdateStrategy({ ...activeStrategy, idea: e.target.value })}
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-[11px] text-[#8B95A5] focus:text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
            />
          </div>
        </div>
      </div>

      {/* 2. Market, Symbol, Timeframe, Direction & CSV OHLCV Override */}
      <div className="bg-[#07090E] border border-[#1B2230] p-2 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-[#8B95A5]">
          MARKT, ZEITRAHMEN &amp; DATENQUELLE
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Symbol (8-Quellen)</label>
            <input
              type="text"
              value={activeStrategy.symbol}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  symbol: e.target.value.toUpperCase(),
                })
              }
              placeholder="z.B. ETH/USD, BTC/USD"
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono font-bold text-[#00E5FF] focus:outline-none focus:border-[#00E5FF]"
            />
          </div>
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Zeitrahmen</label>
            <select
              value={activeStrategy.timeframe}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  timeframe: e.target.value as TimeframeId,
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
            >
              {TIMEFRAMES.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Handelsrichtung</label>
            <select
              value={activeStrategy.direction}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  direction: e.target.value as TradeDirectionMode,
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono text-[#E6EDF3]"
            >
              <option value="BOTH">LONG &amp; SHORT</option>
              <option value="LONG">LONG ONLY</option>
              <option value="SHORT">SHORT ONLY</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">
              Datenzeitraum (60–2000)
            </label>
            <input
              type="number"
              min={60}
              max={2000}
              value={activeStrategy.lookbackBars}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  lookbackBars: Math.max(60, Math.min(2000, Number(e.target.value) || 240)),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums text-[#E6EDF3]"
            />
          </div>
        </div>

        {/* Historical CSV OHLCV Import */}
        <div className="pt-1 border-t border-[#1B2230] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-[#8B95A5] font-mono truncate">
              {customCsvCandles
                ? `CSV: ${customCsvCandles.fileName} (${customCsvCandles.candles.length} Bars)`
                : 'Quelle: Live Exchange Kaskade'}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => csvFileInputRef.current?.click()}
                className="px-2 py-0.5 bg-[#0C1017] hover:border-[#00E5FF] border border-[#1B2230] text-[10px] font-mono text-[#00E5FF] flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3 h-3" />
                <span>CSV OHLCV IMPORT</span>
              </button>
              {customCsvCandles && (
                <button
                  type="button"
                  onClick={() => {
                    setCsvWarning(null);
                    onSetCustomCsvCandles(null);
                  }}
                  title="Zurück zu Live-Exchange-Daten"
                  className="p-0.5 bg-[#0C1017] border border-[#F23645]/50 text-[#F23645] hover:bg-[#F23645]/15"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <input
              ref={csvFileInputRef}
              type="file"
              accept=".csv,.txt"
              onChange={handleCsvFileChange}
              className="hidden"
            />
          </div>
          {csvWarning && (
            <div className="text-[10px] font-mono text-[#F59E0B]">{csvWarning}</div>
          )}
        </div>
      </div>

      {/* 3. Core Parameters & Paper Book */}
      <div className="bg-[#07090E] border border-[#1B2230] p-2 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#8B95A5]">
            KERN-PARAMETER &amp; PAPER BOOK
          </span>
          <span className="text-[9px] font-mono text-[#089981]">CAP ≤ 20 TRADES</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Startkapital ($ USD)</label>
            <input
              type="number"
              min={10}
              step="10"
              value={activeStrategy.initialCapital}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  initialCapital: Number(e.target.value),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums font-bold text-[#089981] focus:outline-none focus:border-[#00E5FF]"
            />
          </div>
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Max. Trades (≤20)</label>
            <input
              type="number"
              min={1}
              max={20}
              value={activeStrategy.maxConcurrentTrades}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  maxConcurrentTrades: Number(e.target.value),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums font-bold text-[#00E5FF]"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-[10px] font-mono tabular-nums">
          <span className="text-[#8B95A5] truncate">
            Book: <span className="text-[#089981] font-bold">${paperCash.toFixed(2)}</span> · Basis $
            {paperInitialBalance.toFixed(0)}
          </span>
          <button
            type="button"
            onClick={onApplyCapitalToBook}
            className="px-1.5 py-0.5 bg-[#089981]/15 hover:bg-[#089981]/30 border border-[#089981]/50 text-[#089981] text-[9px] font-bold uppercase whitespace-nowrap shrink-0"
          >
            AUF BOOK
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Risiko / Trade (%)</label>
            <input
              type="number"
              step="0.25"
              value={activeStrategy.riskPerTradePct}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  riskPerTradePct: Number(e.target.value),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums text-[#E6EDF3]"
            />
          </div>
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Stop-Loss ATR-Mult</label>
            <input
              type="number"
              step="0.1"
              value={activeStrategy.slAtrMult}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  slAtrMult: Number(e.target.value),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums text-[#E6EDF3]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Gebühr / Fee (%)</label>
            <input
              type="number"
              step="0.01"
              value={activeStrategy.feePct}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  feePct: Number(e.target.value),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums text-[#E6EDF3]"
            />
          </div>
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Slippage (bps)</label>
            <input
              type="number"
              step="1"
              value={activeStrategy.slippageBps}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  slippageBps: Number(e.target.value),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums text-[#E6EDF3]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Exit-Modus</label>
            <select
              value={activeStrategy.exitMode}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  exitMode: e.target.value as ExitModeId,
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-[11px] font-mono text-[#E6EDF3]"
            >
              <option value="TP_LADDER">TP Ladder</option>
              <option value="AUTO_TP_MFE">Auto TP [MFE-Quantil]</option>
              <option value="FRACTAL_TP">Fraktal TP</option>
              <option value="TRAILING_STOP">Trailing from Top</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] text-[#8B95A5] block mb-0.5">Ziel Take-Profit (R)</label>
            <input
              type="number"
              step="0.2"
              value={activeStrategy.tpRMultiple}
              onChange={(e) =>
                onUpdateStrategy({
                  ...activeStrategy,
                  tpRMultiple: Number(e.target.value),
                })
              }
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums text-[#E6EDF3]"
            />
          </div>
        </div>
      </div>

      {/* 4. Quant Engine & Advanced Parameters */}
      <div className="bg-[#07090E] border border-[#1B2230]">
        <button
          type="button"
          onClick={() => setShowAdvancedParams((v) => !v)}
          className="w-full px-2.5 py-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#8B95A5] hover:text-[#E6EDF3]"
        >
          <span>QUANT-ENGINE, SL-FIRST &amp; ADAPTIVE FILTER</span>
          {showAdvancedParams ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </button>

        {showAdvancedParams && (
          <div className="p-2 border-t border-[#1B2230] space-y-2">
            {/* Realism & Sizing Toggles */}
            <div className="space-y-1.5 pb-1.5 border-b border-[#1B2230]">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[11px] text-[#00E5FF] font-semibold">
                  SL-First Strict Intrabar Mode
                </span>
                <input
                  type="checkbox"
                  checked={activeStrategy.advanced.slFirstStrictMode ?? true}
                  onChange={(e) => updateAdv({ slFirstStrictMode: e.target.checked })}
                  className="accent-[#00E5FF]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[11px] text-[#089981] font-semibold">
                  Anti-Martingale Sizing (1.1x / 0.85x)
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(activeStrategy.advanced.antiMartingale)}
                  onChange={(e) => updateAdv({ antiMartingale: e.target.checked })}
                  className="accent-[#089981]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[11px] text-[#A855F7] font-semibold">
                  Shadow Engine (Inverse Counter-Check)
                </span>
                <input
                  type="checkbox"
                  checked={activeStrategy.advanced.enableShadowEngine}
                  onChange={(e) => updateAdv({ enableShadowEngine: e.target.checked })}
                  className="accent-[#A855F7]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Fast EMA</label>
                <input
                  type="number"
                  value={activeStrategy.advanced.fastPeriod}
                  onChange={(e) => updateAdv({ fastPeriod: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Slow EMA</label>
                <input
                  type="number"
                  value={activeStrategy.advanced.slowPeriod}
                  onChange={(e) => updateAdv({ slowPeriod: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Fast RSI Len</label>
                <input
                  type="number"
                  min={4}
                  max={21}
                  value={activeStrategy.advanced.rsiFastPeriod ?? 7}
                  onChange={(e) => updateAdv({ rsiFastPeriod: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Min Confidence (1–8)</label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  step={1}
                  value={activeStrategy.advanced.minConfidenceScore ?? 5}
                  onChange={(e) => updateAdv({ minConfidenceScore: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Vol Multiplier</label>
                <input
                  type="number"
                  min={0.5}
                  max={5}
                  step="0.1"
                  value={activeStrategy.advanced.volumeMultiplier ?? 1.2}
                  onChange={(e) => updateAdv({ volumeMultiplier: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Min ATR (%)</label>
                <input
                  type="number"
                  min={0.01}
                  max={3}
                  step="0.05"
                  value={activeStrategy.advanced.atrMinPct ?? 0.12}
                  onChange={(e) => updateAdv({ atrMinPct: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">KNN K / Lookback</label>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="number"
                    min={3}
                    max={15}
                    value={activeStrategy.advanced.knnK ?? 7}
                    onChange={(e) => updateAdv({ knnK: Number(e.target.value) })}
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                    title="KNN Nachbarn K"
                  />
                  <input
                    type="number"
                    min={40}
                    max={300}
                    step={10}
                    value={activeStrategy.advanced.knnLookback ?? 140}
                    onChange={(e) => updateAdv({ knnLookback: Number(e.target.value) })}
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                    title="KNN Lookback Bars"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">ATR %ile (Low/High)</label>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="number"
                    min={5}
                    max={50}
                    value={activeStrategy.advanced.atrPercentileLow ?? 30}
                    onChange={(e) => updateAdv({ atrPercentileLow: Number(e.target.value) })}
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min={50}
                    max={98}
                    value={activeStrategy.advanced.atrPercentileHigh ?? 70}
                    onChange={(e) => updateAdv({ atrPercentileHigh: Number(e.target.value) })}
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Partial TP1 (R) / Trail</label>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="number"
                    min={1}
                    max={5}
                    step="0.2"
                    value={activeStrategy.advanced.partialTp1R ?? 2.0}
                    onChange={(e) => updateAdv({ partialTp1R: Number(e.target.value) })}
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min={0.5}
                    max={4}
                    step="0.1"
                    value={activeStrategy.advanced.trailingAtrMult ?? 1.5}
                    onChange={(e) => updateAdv({ trailingAtrMult: Number(e.target.value) })}
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Min. cos(φ) / Hebel</label>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="number"
                    step="0.05"
                    min={0}
                    max={0.95}
                    value={activeStrategy.advanced.cosPhiThreshold}
                    onChange={(e) => updateAdv({ cosPhiThreshold: Number(e.target.value) })}
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={activeStrategy.leverage}
                    onChange={(e) =>
                      onUpdateStrategy({ ...activeStrategy, leverage: Number(e.target.value) })
                    }
                    className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Z-Score Schwelle</label>
                <input
                  type="number"
                  step="0.05"
                  value={activeStrategy.advanced.zScoreThreshold}
                  onChange={(e) => updateAdv({ zScoreThreshold: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-0.5">Profit-Lock Giveback R</label>
                <input
                  type="number"
                  step="0.05"
                  value={activeStrategy.advanced.profitLockGivebackR}
                  onChange={(e) => updateAdv({ profitLockGivebackR: Number(e.target.value) })}
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono tabular-nums"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {validationError && (
        <div className="p-2 bg-[#F23645]/15 border border-[#F23645] text-[11px] text-[#F23645] font-mono">
          {validationError}
        </div>
      )}

      {/* 5. Primary Backtest Actions */}
      <div className="space-y-1.5 pt-1 pb-2">
        <button
          type="button"
          disabled={isJobRunning}
          onClick={() => onRunBacktest(activeStrategy)}
          className={`w-full py-2.5 px-3 font-bold text-xs tracking-wider uppercase flex items-center justify-center gap-2 border transition-colors whitespace-nowrap ${
            isJobRunning
              ? 'bg-[#1B2230] border-[#263042] text-[#8B95A5] cursor-not-allowed'
              : 'bg-[#089981] hover:bg-[#089981]/90 border-[#089981] text-white'
          }`}
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>{isJobRunning ? 'BERECHNUNG LÄUFT...' : 'BACKTEST STARTEN'}</span>
        </button>

        {isJobRunning && (
          <button
            type="button"
            onClick={onCancelJob}
            className="w-full py-1.5 bg-[#F23645]/20 border border-[#F23645] text-[#F23645] text-[11px] font-mono font-bold uppercase whitespace-nowrap"
          >
            JOB ABBRECHEN
          </button>
        )}

        {onOpenOptimizer && (
          <button
            type="button"
            onClick={onOpenOptimizer}
            className="w-full py-2 px-3 bg-[#00E5FF]/10 hover:bg-[#00E5FF]/20 border border-[#00E5FF]/50 text-[#00E5FF] font-mono font-bold text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>PARAMETER IM OPTIMIZER-LAB TUNEN</span>
          </button>
        )}
      </div>
    </div>
  );
};
