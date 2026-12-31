import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DataProviderId,
  OHLCVCandle,
  OptimizerParamKey,
  StrategyDefinition,
} from '../../types/terminal';
import type {
  ApplyGateDecision,
  CandidateSpec,
  CostConfig,
  CostPresetId,
  HoldoutLifecycleState,
  InstrumentMarketType,
  MarketDatasetManifest,
  OptimizerParamBoundV2,
  ParameterGolfEntry,
  ResearchOverrideAuditEntry,
  ValidationEvidence,
  WalkForwardMode,
} from '../../types/optimizerContracts';
import {
  applyCostConfigToStrategy,
  buildCostConfig,
} from '../../engine/backtest/costLedger';
import {
  buildCandidateSpec,
  buildCompact3DBoundsPreset,
  buildDefaultOptimizerBoundsV2,
  buildEvaluationKey,
  canonicalizeParams,
  computeAutoMinTrades,
  extractStrategyBaselineParams,
} from '../../engine/optimizer/candidateModel';
import {
  createResearchOverrideAudit,
  evaluateApplyGate,
} from '../../engine/optimizer/applyGate';
import {
  applyOptimizerParamsToStrategy,
  generatePineScriptV6Strict,
} from '../../engine/quantStrategyEngine';
import {
  buildLocalFallbackManifest,
  createSealedSplitApi,
  fetchDeepHistoryApi,
  openHoldoutOnceApi,
  persistResearchOverrideApi,
} from './optimizerLabClient';
import { useParameterGolfRunner } from './useParameterGolfRunner';

export interface UseHardenedOptimizerLabArgs {
  activeStrategy: StrategyDefinition;
  fallbackCandles: OHLCVCandle[];
  activeProvider: DataProviderId;
  fitnessMetric: 'SHARPE' | 'PER';
  nWfWindows: number;
  onApplyOptimizedStrategy: (
    updatedStrategy: StrategyDefinition,
    generatedPineV6: string,
    noticeMsg: string
  ) => void;
  onAppliedNotice?: (notice: string) => void;
}

export function useHardenedOptimizerLab({
  activeStrategy,
  fallbackCandles,
  activeProvider,
  fitnessMetric,
  nWfWindows,
  onApplyOptimizedStrategy,
  onAppliedNotice,
}: UseHardenedOptimizerLabArgs) {
  const [labViewMode, setLabViewMode] = useState<'BENCHMARK' | 'PARAMETER_GOLF'>('PARAMETER_GOLF');
  const [deepLimit, setDeepLimit] = useState<number>(5000);
  const [instrumentType, setInstrumentType] = useState<InstrumentMarketType>(
    activeStrategy.instrumentType ?? 'SPOT'
  );
  const [allowProxy, setAllowProxy] = useState<boolean>(false);
  const [loadingDeepHistory, setLoadingDeepHistory] = useState<boolean>(false);
  const [deepHistoryError, setDeepHistoryError] = useState<string | null>(null);
  const [deepCandles, setDeepCandles] = useState<OHLCVCandle[] | null>(null);
  const [datasetManifest, setDatasetManifest] = useState<MarketDatasetManifest | null>(null);

  const [splitId, setSplitId] = useState<string | null>(null);
  const [devCandles, setDevCandles] = useState<OHLCVCandle[] | null>(null);
  const [holdoutBarsCount, setHoldoutBarsCount] = useState<number>(0);
  const [holdoutState, setHoldoutState] = useState<HoldoutLifecycleState>('UNOPENED');

  const [costConfig, setCostConfig] = useState<CostConfig>(() =>
    buildCostConfig({
      preset: 'CONSERVATIVE',
      instrumentType: activeStrategy.instrumentType ?? 'SPOT',
      strategy: activeStrategy,
    })
  );

  const [wfMode, setWfMode] = useState<WalkForwardMode>('ROLLING');
  const [boundsV2, setBoundsV2] = useState<OptimizerParamBoundV2[]>(() =>
    buildCompact3DBoundsPreset(activeStrategy)
  );
  const [manualMinTradesTouched, setManualMinTradesTouched] = useState<boolean>(false);

  const effectiveBarCount = deepCandles?.length ?? fallbackCandles.length;
  const autoMinTrades = useMemo(
    () =>
      computeAutoMinTrades({
        totalClosedBars: effectiveBarCount,
        timeframe: activeStrategy.timeframe,
        trainRatio: 0.6,
        wfWindows: nWfWindows,
        warmupBars: 50,
      }),
    [effectiveBarCount, activeStrategy.timeframe, nWfWindows]
  );

  const [minTotalTrades, setMinTotalTrades] = useState<number>(autoMinTrades.minTotalTrades);
  const [minOosTrades, setMinOosTrades] = useState<number>(autoMinTrades.minOosTrades);

  useEffect(() => {
    if (!manualMinTradesTouched) {
      setMinTotalTrades(autoMinTrades.minTotalTrades);
      setMinOosTrades(autoMinTrades.minOosTrades);
    }
  }, [autoMinTrades.minTotalTrades, autoMinTrades.minOosTrades, manualMinTradesTouched]);

  const [gateModalOpen, setGateModalOpen] = useState<boolean>(false);
  const [gateSourcePath, setGateSourcePath] =
    useState<ResearchOverrideAuditEntry['sourcePath']>('WINNER');
  const [gateSourceLabel, setGateSourceLabel] = useState<string>('');
  const [gateCandidate, setGateCandidate] = useState<CandidateSpec | null>(null);
  const [gateEvidence, setGateEvidence] = useState<ValidationEvidence | null>(null);
  const [openingHoldout, setOpeningHoldout] = useState<boolean>(false);
  const [holdoutError, setHoldoutError] = useState<string | null>(null);

  const handleChangeInstrumentType = useCallback(
    (nextType: InstrumentMarketType) => {
      setInstrumentType(nextType);
      setCostConfig((prev) =>
        buildCostConfig({
          preset: prev.preset,
          instrumentType: nextType,
          strategy: activeStrategy,
          manual:
            prev.preset === 'MANUAL'
              ? {
                  feePctPerSide: prev.feePctPerSide,
                  slippageBpsPerSide: prev.slippageBpsPerSide,
                  fundingBpsPer8h: nextType === 'SPOT' ? 0 : prev.fundingBpsPer8h,
                }
              : undefined,
        })
      );
    },
    [activeStrategy]
  );

  const handleChangeCostPreset = useCallback(
    (preset: CostPresetId) => {
      setCostConfig(buildCostConfig({ preset, instrumentType, strategy: activeStrategy }));
    },
    [instrumentType, activeStrategy]
  );

  const handleChangeManualCost = useCallback(
    (patch: { feePctPerSide?: number; slippageBpsPerSide?: number; fundingBpsPer8h?: number }) => {
      setCostConfig((prev) =>
        buildCostConfig({
          preset: 'MANUAL',
          instrumentType,
          strategy: activeStrategy,
          manual: {
            feePctPerSide: patch.feePctPerSide ?? prev.feePctPerSide,
            slippageBpsPerSide: patch.slippageBpsPerSide ?? prev.slippageBpsPerSide,
            fundingBpsPer8h: patch.fundingBpsPer8h ?? prev.fundingBpsPer8h,
          },
        })
      );
    },
    [instrumentType, activeStrategy]
  );

  const ensureSealedSplit = useCallback(
    async (manifest: MarketDatasetManifest, closedCandles: OHLCVCandle[]) => {
      const res = await createSealedSplitApi(manifest, closedCandles);
      setSplitId(res.splitId);
      setDevCandles(res.devCandles);
      setHoldoutBarsCount(res.holdoutBarsCount);
      setHoldoutState(res.holdoutState);
      return res;
    },
    []
  );

  const handleFetchDeepHistory = useCallback(async () => {
    setLoadingDeepHistory(true);
    setDeepHistoryError(null);
    try {
      const { candles: fetched, manifest } = await fetchDeepHistoryApi({
        symbol: activeStrategy.symbol,
        timeframe: activeStrategy.timeframe,
        limit: deepLimit,
        instrumentType,
        provider: activeProvider,
        allowProxy,
      });
      setDeepCandles(fetched);
      setDatasetManifest(manifest);
      setGateEvidence(null);
      await ensureSealedSplit(manifest, fetched);
    } catch (err: any) {
      setDeepHistoryError(err?.message || 'Deep-History Abruf fehlgeschlagen.');
    } finally {
      setLoadingDeepHistory(false);
    }
  }, [
    activeStrategy.symbol,
    activeStrategy.timeframe,
    deepLimit,
    instrumentType,
    activeProvider,
    allowProxy,
    ensureSealedSplit,
  ]);

  const golf = useParameterGolfRunner({
    activeStrategy,
    activeProvider,
    instrumentType,
    costConfig,
    boundsV2,
    fitnessMetric,
    wfMode,
    nWfWindows,
    minTotalTrades,
    minOosTrades,
    datasetManifest,
    devCandles,
    splitId,
    holdoutBarsCount,
    deepCandles,
    fallbackCandles,
    setDatasetManifest,
    ensureSealedSplit,
    onError: setDeepHistoryError,
  });

  const openApplyGateForParams = useCallback(
    (
      params: Record<OptimizerParamKey, number>,
      sourcePath: ResearchOverrideAuditEntry['sourcePath'],
      sourceLabel: string
    ) => {
      const baseline = canonicalizeParams(extractStrategyBaselineParams(activeStrategy), boundsV2);
      const canonical = canonicalizeParams(params, boundsV2);
      const cand = buildCandidateSpec({
        params: canonical,
        baselineParams: baseline,
        strategy: activeStrategy,
        instrumentType: costConfig.instrumentType,
        costConfig,
      });
      setGateSourcePath(sourcePath);
      setGateSourceLabel(sourceLabel);
      setGateCandidate(cand);
      setHoldoutError(null);
      if (gateEvidence?.evaluationKey.candidateId !== cand.candidateId) {
        setGateEvidence(null);
      }
      setGateModalOpen(true);
    },
    [activeStrategy, boundsV2, costConfig, gateEvidence]
  );

  const handleOpenHoldoutOnce = useCallback(async () => {
    if (!gateCandidate) return;
    setOpeningHoldout(true);
    setHoldoutError(null);
    try {
      let targetSplitId = splitId;
      if (!targetSplitId) {
        const rawSource = deepCandles && deepCandles.length >= 60 ? deepCandles : fallbackCandles;
        if (rawSource.length < 60) {
          throw new Error('Mindestens 60 geschlossene Kerzen für Holdout benötigt.');
        }
        const localManifest =
          datasetManifest ??
          buildLocalFallbackManifest({
            candles: rawSource,
            provider: activeProvider,
            instrumentType,
            strategy: activeStrategy,
          });
        setDatasetManifest(localManifest);
        const splitRes = await ensureSealedSplit(localManifest, rawSource);
        targetSplitId = splitRes.splitId;
      }

      const res = await openHoldoutOnceApi({
        splitId: targetSplitId,
        candidate: gateCandidate,
        strategy: activeStrategy,
        provider: activeProvider,
        minOosTrades,
        objectiveMetric: fitnessMetric,
      });
      setGateEvidence(res.evidence);
      setHoldoutState(res.holdoutState);
    } catch (err: any) {
      setHoldoutError(err?.message || 'Holdout-Prüfung fehlgeschlagen.');
    } finally {
      setOpeningHoldout(false);
    }
  }, [
    splitId,
    gateCandidate,
    deepCandles,
    fallbackCandles,
    datasetManifest,
    activeProvider,
    instrumentType,
    activeStrategy,
    ensureSealedSplit,
    minOosTrades,
    fitnessMetric,
  ]);

  const effectiveDatasetManifest = useMemo(
    () =>
      datasetManifest ??
      buildLocalFallbackManifest({
        candles: fallbackCandles,
        provider: activeProvider,
        instrumentType,
        strategy: activeStrategy,
      }),
    [datasetManifest, fallbackCandles, activeProvider, instrumentType, activeStrategy]
  );

  const gateDecision: ApplyGateDecision | null = useMemo(() => {
    if (!gateCandidate) return null;
    const expectedKey = buildEvaluationKey(
      gateCandidate,
      effectiveDatasetManifest.dataHash,
      splitId ?? 'no_split'
    );
    return evaluateApplyGate({
      candidate: gateCandidate,
      expectedEvaluationKey: expectedKey,
      datasetManifest: effectiveDatasetManifest,
      evidence: gateEvidence,
    });
  }, [gateCandidate, effectiveDatasetManifest, splitId, gateEvidence]);

  const executeApply = useCallback(
    (tag: 'APPROVED' | 'RESEARCH_OVERRIDE', note?: string) => {
      if (!gateCandidate || !gateDecision) return;
      const withParams = applyOptimizerParamsToStrategy(activeStrategy, gateCandidate.params);
      const withCosts = applyCostConfigToStrategy(withParams, gateCandidate.costConfig);
      const pine = generatePineScriptV6Strict(withCosts);

      if (tag === 'RESEARCH_OVERRIDE') {
        const expectedKey = buildEvaluationKey(
          gateCandidate,
          effectiveDatasetManifest.dataHash,
          splitId ?? 'no_split'
        );
        const audit = createResearchOverrideAudit({
          sourcePath: gateSourcePath,
          candidateId: gateCandidate.candidateId,
          evaluationKey: expectedKey,
          gateDecision,
          userAcknowledgedNote: note || '',
        });
        persistResearchOverrideApi(audit);
      }

      const prefix =
        tag === 'RESEARCH_OVERRIDE' ? '[RESEARCH_OVERRIDE · PAPER] ' : '[70%-OOS FREIGEGEBEN] ';
      const notice = `${prefix}${gateSourceLabel}: SL ${withCosts.slAtrMult}x · TP ${withCosts.tpRMultiple}R · Fee ${withCosts.feePct}% · Slip ${withCosts.slippageBps}bps · Funding ${withCosts.fundingRateBpsPer8h ?? 0}bps/8h`;
      onAppliedNotice?.(notice);
      onApplyOptimizedStrategy(withCosts, pine, notice);
      setGateModalOpen(false);
    },
    [
      gateCandidate,
      gateDecision,
      activeStrategy,
      effectiveDatasetManifest.dataHash,
      splitId,
      gateSourcePath,
      gateSourceLabel,
      onApplyOptimizedStrategy,
      onAppliedNotice,
    ]
  );

  const handleFreezeAndValidateEntry = useCallback(
    (entry: ParameterGolfEntry) => {
      openApplyGateForParams(
        entry.candidate.params,
        'GOLF_ENTRY',
        `Parameter Golf ${entry.algorithm} (Seed ${entry.seed})`
      );
    },
    [openApplyGateForParams]
  );

  const handleChangeBound = useCallback((idx: number, patch: Partial<OptimizerParamBoundV2>) => {
    setBoundsV2((prev) => prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  }, []);

  return {
    labViewMode,
    setLabViewMode,
    deepLimit,
    setDeepLimit,
    instrumentType,
    handleChangeInstrumentType,
    allowProxy,
    setAllowProxy,
    loadingDeepHistory,
    deepHistoryError,
    deepCandles,
    datasetManifest,
    splitId,
    holdoutState,
    costConfig,
    handleChangeCostPreset,
    handleChangeManualCost,
    wfMode,
    setWfMode,
    minTotalTrades,
    minOosTrades,
    autoMinTrades,
    setMinTotalTradesManual: (v: number) => {
      setManualMinTradesTouched(true);
      setMinTotalTrades(v);
    },
    setMinOosTradesManual: (v: number) => {
      setManualMinTradesTouched(true);
      setMinOosTrades(v);
    },
    resetAutoMinTrades: () => {
      setManualMinTradesTouched(false);
      setMinTotalTrades(autoMinTrades.minTotalTrades);
      setMinOosTrades(autoMinTrades.minOosTrades);
    },
    boundsV2,
    handleChangeBound,
    handleApplyCompact3DPreset: () => setBoundsV2(buildCompact3DBoundsPreset(activeStrategy)),
    handleResetBoundsFull: () => setBoundsV2(buildDefaultOptimizerBoundsV2(activeStrategy)),
    handleFetchDeepHistory,
    ...golf,
    handleFreezeAndValidateEntry,
    openApplyGateForParams,
    gateModalOpen,
    setGateModalOpen,
    gateSourcePath,
    gateSourceLabel,
    gateCandidate,
    gateEvidence,
    gateDecision,
    openingHoldout,
    holdoutError,
    handleOpenHoldoutOnce,
    executeApply,
  };
}
