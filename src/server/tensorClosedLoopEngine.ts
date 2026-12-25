import fs from 'fs';
import path from 'path';
import {
  BoostTreeNode,
  GradientBoostMetrics,
  GradientBoostModelArtifact,
  TENSOR_FEATURE_COUNT,
  TENSOR_FEATURE_LABELS,
  TENSOR_FEATURE_NAMES,
  TensorDecision,
  TensorLoopConfig,
  TensorLoopStateResponse,
  TensorOutcomeRequest,
  TensorSampleRecord,
  TensorScoreRequest,
  TensorScoreResponse,
  sanitizeFiniteNumber,
  sanitizeTensorVector,
} from '../shared/tensorLoopContracts';

const STORE_FILE_PATH = path.resolve(process.cwd(), '.omega_tensor_loop_store.json');
const MAX_SAMPLES = 1000;
const L2_LAMBDA = 1.5;
const MIN_SPLIT_GAIN = 0.04;
const MIN_CHILD_HESSIAN = 0.6;

export const DEFAULT_TENSOR_LOOP_CONFIG: TensorLoopConfig = {
  enabled: true,
  minProbabilityThreshold: 0.58,
  autoRetrainEveryNSamples: 10,
  minSamplesToEnforce: 15,
  maxDepth: 2,
  numTrees: 18,
  learningRate: 0.14,
};

interface PersistedTensorLoopStore {
  config: TensorLoopConfig;
  model: GradientBoostModelArtifact;
  samples: TensorSampleRecord[];
  labeledSinceLastRetrain: number;
}

function sigmoid(x: number): number {
  const clamped = Math.max(-18, Math.min(18, x));
  return 1 / (1 + Math.exp(-clamped));
}

function clampConfig(raw?: Partial<TensorLoopConfig>): TensorLoopConfig {
  const base = { ...DEFAULT_TENSOR_LOOP_CONFIG };
  if (!raw || typeof raw !== 'object') return base;
  if (typeof raw.enabled === 'boolean') base.enabled = raw.enabled;
  if (typeof raw.minProbabilityThreshold === 'number' && Number.isFinite(raw.minProbabilityThreshold)) {
    base.minProbabilityThreshold = Math.max(
      0.35,
      Math.min(0.85, Number(raw.minProbabilityThreshold.toFixed(2)))
    );
  }
  if (typeof raw.autoRetrainEveryNSamples === 'number' && Number.isFinite(raw.autoRetrainEveryNSamples)) {
    base.autoRetrainEveryNSamples = Math.max(3, Math.min(100, Math.round(raw.autoRetrainEveryNSamples)));
  }
  if (typeof raw.minSamplesToEnforce === 'number' && Number.isFinite(raw.minSamplesToEnforce)) {
    base.minSamplesToEnforce = Math.max(5, Math.min(200, Math.round(raw.minSamplesToEnforce)));
  }
  if (typeof raw.maxDepth === 'number' && Number.isFinite(raw.maxDepth)) {
    base.maxDepth = Math.max(1, Math.min(4, Math.round(raw.maxDepth)));
  }
  if (typeof raw.numTrees === 'number' && Number.isFinite(raw.numTrees)) {
    base.numTrees = Math.max(4, Math.min(60, Math.round(raw.numTrees)));
  }
  if (typeof raw.learningRate === 'number' && Number.isFinite(raw.learningRate)) {
    base.learningRate = Math.max(0.03, Math.min(0.4, Number(raw.learningRate.toFixed(2))));
  }
  return base;
}

function createEmptyMetrics(): GradientBoostMetrics {
  return {
    totalSamples: 0,
    labeledSamples: 0,
    pendingOutcomeSamples: 0,
    positiveRatePct: 0,
    trainSamples: 0,
    valSamples: 0,
    valAccuracyPct: 0,
    valBrierScore: 0,
    valLogLoss: 0,
    valAucProxy: 0.5,
    fakeoutsBlockedCount: 0,
    modelBlocksCount: 0,
    bar3BlocksCount: 0,
    releasedCount: 0,
    shadowPassedCount: 0,
  };
}

function createDefaultModel(cfg: TensorLoopConfig): GradientBoostModelArtifact {
  return {
    version: 0,
    trainedAt: null,
    numTrees: cfg.numTrees,
    maxDepth: cfg.maxDepth,
    learningRate: cfg.learningRate,
    l2Lambda: L2_LAMBDA,
    baseLogit: 0,
    trees: [],
    featureImportance: new Array(TENSOR_FEATURE_COUNT).fill(0),
    metrics: createEmptyMetrics(),
  };
}

function predictTree(node: BoostTreeNode, features: number[]): number {
  let cur = node;
  while (!cur.isLeaf && cur.featureIndex !== undefined && cur.threshold !== undefined) {
    const val = features[cur.featureIndex] ?? 0;
    cur = val <= cur.threshold ? (cur.left || cur) : (cur.right || cur);
    if (!cur.left && !cur.right) break;
  }
  return cur.leafValue ?? 0;
}

function predictLogit(model: GradientBoostModelArtifact, features: number[]): number {
  let score = model.baseLogit;
  for (const tree of model.trees) {
    score += model.learningRate * predictTree(tree, features);
  }
  return score;
}

/**
 * Calibrated prior heuristic used during cold start (shadow scoring before enough real labels exist)
 * so the host immediately sees meaningful p(Valid) estimates derived from the 1D tensor.
 */
function coldStartPriorProbability(features: number[]): number {
  const moveBar3 = features[1] ?? 0;
  const stepBar3 = features[3] ?? 0;
  const maxAdverse = features[5] ?? 0;
  const pullbackRatio = features[6] ?? 0;
  const rvol = features[7] ?? 1;
  const change24hAligned = features[9] ?? 0;
  const isClosed = features[11] ?? 0;
  const sourceTier = features[12] ?? 0.5;

  let logit = 0.05;
  logit += Math.max(-1.2, Math.min(1.5, moveBar3 * 1.4));
  logit += Math.max(-0.8, Math.min(0.8, stepBar3 * 1.1));
  logit -= Math.min(1.3, Math.abs(Math.min(0, maxAdverse)) * 1.6);
  logit -= Math.min(0.7, pullbackRatio * 0.45);
  logit += Math.max(-0.2, Math.min(0.65, (rvol - 1.2) * 0.25));
  logit += Math.max(-0.35, Math.min(0.45, change24hAligned * 0.04));
  logit += isClosed > 0.5 ? 0.22 : 0;
  logit += (sourceTier - 0.5) * 0.3;
  return Number(sigmoid(logit).toFixed(4));
}

function computeAucProxy(pairs: Array<{ y: 0 | 1; p: number }>): number {
  const pos = pairs.filter((x) => x.y === 1);
  const neg = pairs.filter((x) => x.y === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  let total = 0;
  for (const a of pos) {
    for (const b of neg) {
      total += 1;
      if (a.p > b.p) wins += 1;
      else if (a.p === b.p) wins += 0.5;
    }
  }
  return Number((wins / Math.max(1, total)).toFixed(4));
}

function buildBoostTree(
  indices: number[],
  X: number[][],
  grad: number[],
  hess: number[],
  depth: number,
  maxDepth: number,
  l2Lambda: number,
  gainAccumulator: number[]
): BoostTreeNode {
  let G = 0;
  let H = 0;
  for (const i of indices) {
    G += grad[i];
    H += hess[i];
  }

  const leafValue = Number((-G / (H + l2Lambda)).toFixed(5));
  if (depth >= maxDepth || indices.length < 4 || H < MIN_CHILD_HESSIAN * 2) {
    return { isLeaf: true, leafValue };
  }

  const parentScore = (G * G) / (H + l2Lambda);
  let bestGain = MIN_SPLIT_GAIN;
  let bestFeature = -1;
  let bestThreshold = 0;
  let bestLeft: number[] = [];
  let bestRight: number[] = [];

  for (let f = 0; f < TENSOR_FEATURE_COUNT; f++) {
    const vals = indices.map((idx) => X[idx][f] ?? 0).sort((a, b) => a - b);
    if (vals[0] === vals[vals.length - 1]) continue;

    // Candidate quantile split thresholds (fast, deterministic, avoids overfitting exact floats)
    const candidateSet = new Set<number>();
    const steps = Math.min(8, vals.length - 1);
    for (let s = 1; s <= steps; s++) {
      const qIdx = Math.floor((s / (steps + 1)) * vals.length);
      candidateSet.add(vals[Math.max(0, Math.min(vals.length - 1, qIdx))]);
    }

    for (const threshold of candidateSet) {
      let GL = 0;
      let HL = 0;
      let GR = 0;
      let HR = 0;
      const leftIdx: number[] = [];
      const rightIdx: number[] = [];

      for (const idx of indices) {
        if ((X[idx][f] ?? 0) <= threshold) {
          GL += grad[idx];
          HL += hess[idx];
          leftIdx.push(idx);
        } else {
          GR += grad[idx];
          HR += hess[idx];
          rightIdx.push(idx);
        }
      }

      if (leftIdx.length < 2 || rightIdx.length < 2) continue;
      if (HL < MIN_CHILD_HESSIAN || HR < MIN_CHILD_HESSIAN) continue;

      const gain =
        0.5 * ((GL * GL) / (HL + l2Lambda) + (GR * GR) / (HR + l2Lambda) - parentScore) - 0.01;
      if (gain > bestGain) {
        bestGain = gain;
        bestFeature = f;
        bestThreshold = Number(threshold.toFixed(5));
        bestLeft = leftIdx;
        bestRight = rightIdx;
      }
    }
  }

  if (bestFeature === -1) {
    return { isLeaf: true, leafValue };
  }

  gainAccumulator[bestFeature] += bestGain;

  return {
    isLeaf: false,
    featureIndex: bestFeature,
    threshold: bestThreshold,
    left: buildBoostTree(bestLeft, X, grad, hess, depth + 1, maxDepth, l2Lambda, gainAccumulator),
    right: buildBoostTree(bestRight, X, grad, hess, depth + 1, maxDepth, l2Lambda, gainAccumulator),
  };
}

function summarizeSampleCounts(
  samples: TensorSampleRecord[],
  metrics: GradientBoostMetrics
): GradientBoostMetrics {
  const labeled = samples.filter((s) => s.finalLabel === 0 || s.finalLabel === 1);
  const pos = labeled.filter((s) => s.finalLabel === 1).length;
  const bar3Blocks = samples.filter((s) => s.decision === 'BLOCKED_BAR3').length;
  const modelBlocks = samples.filter((s) => s.decision === 'BLOCKED_MODEL').length;
  const released = samples.filter((s) => s.decision === 'RELEASED').length;
  const shadowPassed = samples.filter((s) => s.decision === 'SHADOW_PASSED').length;

  return {
    ...metrics,
    totalSamples: samples.length,
    labeledSamples: labeled.length,
    pendingOutcomeSamples: samples.length - labeled.length,
    positiveRatePct: labeled.length > 0 ? Number(((pos / labeled.length) * 100).toFixed(1)) : 0,
    bar3BlocksCount: bar3Blocks,
    modelBlocksCount: modelBlocks,
    fakeoutsBlockedCount: bar3Blocks + modelBlocks,
    releasedCount: released,
    shadowPassedCount: shadowPassed,
  };
}

let inMemoryStore: PersistedTensorLoopStore | null = null;

function persistStore(store: PersistedTensorLoopStore): void {
  try {
    const tmp = `${STORE_FILE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_FILE_PATH);
  } catch (err: any) {
    console.error('[TensorLoop] Failed to persist store:', err?.message || err);
  }
}

function loadStore(): PersistedTensorLoopStore {
  if (inMemoryStore) return inMemoryStore;
  try {
    if (fs.existsSync(STORE_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE_PATH, 'utf8'));
      const cfg = clampConfig(parsed?.config);
      const samples = Array.isArray(parsed?.samples)
        ? (parsed.samples as TensorSampleRecord[]).slice(0, MAX_SAMPLES)
        : [];
      const model: GradientBoostModelArtifact =
        parsed?.model && Array.isArray(parsed.model.trees)
          ? {
              ...createDefaultModel(cfg),
              ...parsed.model,
              featureImportance:
                Array.isArray(parsed.model.featureImportance) &&
                parsed.model.featureImportance.length === TENSOR_FEATURE_COUNT
                  ? parsed.model.featureImportance
                  : new Array(TENSOR_FEATURE_COUNT).fill(0),
            }
          : createDefaultModel(cfg);
      model.metrics = summarizeSampleCounts(samples, model.metrics);
      inMemoryStore = {
        config: cfg,
        model,
        samples,
        labeledSinceLastRetrain:
          typeof parsed?.labeledSinceLastRetrain === 'number'
            ? parsed.labeledSinceLastRetrain
            : 0,
      };
      return inMemoryStore;
    }
  } catch (err: any) {
    console.error('[TensorLoop] Failed to load store, starting fresh:', err?.message || err);
  }
  const cfg = { ...DEFAULT_TENSOR_LOOP_CONFIG };
  inMemoryStore = {
    config: cfg,
    model: createDefaultModel(cfg),
    samples: [],
    labeledSinceLastRetrain: 0,
  };
  return inMemoryStore;
}

export function getTensorLoopState(): TensorLoopStateResponse {
  const store = loadStore();
  store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);
  const labeled = store.model.metrics.labeledSamples;
  const isEnforcing =
    store.config.enabled &&
    store.model.version > 0 &&
    labeled >= store.config.minSamplesToEnforce;
  const shadowRemainingSamples = Math.max(0, store.config.minSamplesToEnforce - labeled);
  const { trees, ...modelMeta } = store.model;

  return {
    config: { ...store.config },
    model: {
      ...modelMeta,
      treeCount: trees.length,
    },
    isEnforcing,
    shadowRemainingSamples,
    featureNames: TENSOR_FEATURE_NAMES,
    featureLabels: TENSOR_FEATURE_LABELS,
    samples: store.samples.slice(0, 120),
    lastRetrainDeltaCount: store.labeledSinceLastRetrain,
  };
}

export function updateTensorLoopConfig(
  patch: Partial<TensorLoopConfig>
): TensorLoopStateResponse {
  const store = loadStore();
  store.config = clampConfig({ ...store.config, ...patch });
  persistStore(store);
  return getTensorLoopState();
}

export function retrainTensorLoopModel(): TensorLoopStateResponse {
  const store = loadStore();
  const labeled = store.samples.filter(
    (s): s is TensorSampleRecord & { finalLabel: 0 | 1 } =>
      s.finalLabel === 0 || s.finalLabel === 1
  );

  if (labeled.length < 8) {
    store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);
    persistStore(store);
    return getTensorLoopState();
  }

  // Interleaved chronological 80/20 split so both train & val cover different market regimes
  const trainSet: Array<TensorSampleRecord & { finalLabel: 0 | 1 }> = [];
  const valSet: Array<TensorSampleRecord & { finalLabel: 0 | 1 }> = [];
  labeled.forEach((sample, idx) => {
    if (idx % 5 === 4 && labeled.length >= 10) {
      valSet.push(sample);
    } else {
      trainSet.push(sample);
    }
  });
  if (valSet.length === 0) {
    valSet.push(...trainSet.slice(-Math.max(1, Math.floor(trainSet.length * 0.2))));
  }

  const X = trainSet.map((s) => sanitizeTensorVector(s.features));
  const y = trainSet.map((s) => s.finalLabel);
  const posCount = y.reduce<number>((acc, v) => acc + v, 0);
  const baseProb = Math.max(0.05, Math.min(0.95, posCount / Math.max(1, y.length)));
  const baseLogit = Number(Math.log(baseProb / (1 - baseProb)).toFixed(5));

  const rawScores = new Array<number>(X.length).fill(baseLogit);
  const grad = new Array<number>(X.length).fill(0);
  const hess = new Array<number>(X.length).fill(0);
  const gainAccum = new Array<number>(TENSOR_FEATURE_COUNT).fill(0);
  const trees: BoostTreeNode[] = [];
  const allIndices = X.map((_, i) => i);

  for (let t = 0; t < store.config.numTrees; t++) {
    for (let i = 0; i < X.length; i++) {
      const p = sigmoid(rawScores[i]);
      grad[i] = p - y[i];
      hess[i] = Math.max(0.01, p * (1 - p));
    }

    const tree = buildBoostTree(
      allIndices,
      X,
      grad,
      hess,
      0,
      store.config.maxDepth,
      L2_LAMBDA,
      gainAccum
    );
    if (tree.isLeaf && Math.abs(tree.leafValue ?? 0) < 1e-4) {
      break;
    }
    trees.push(tree);

    for (let i = 0; i < X.length; i++) {
      rawScores[i] += store.config.learningRate * predictTree(tree, X[i]);
    }
  }

  const totalGain = gainAccum.reduce((a, b) => a + b, 0);
  const featureImportance =
    totalGain > 0
      ? gainAccum.map((g) => Number(((g / totalGain) * 100).toFixed(2)))
      : new Array(TENSOR_FEATURE_COUNT).fill(0);

  const nextModel: GradientBoostModelArtifact = {
    version: store.model.version + 1,
    trainedAt: Date.now(),
    numTrees: trees.length,
    maxDepth: store.config.maxDepth,
    learningRate: store.config.learningRate,
    l2Lambda: L2_LAMBDA,
    baseLogit,
    trees,
    featureImportance,
    metrics: createEmptyMetrics(),
  };

  // Evaluate on validation set
  let correct = 0;
  let brierSum = 0;
  let logLossSum = 0;
  const valPairs: Array<{ y: 0 | 1; p: number }> = [];
  for (const s of valSet) {
    const p = sigmoid(predictLogit(nextModel, sanitizeTensorVector(s.features)));
    const pSafe = Math.max(1e-5, Math.min(1 - 1e-5, p));
    const predClass = p >= store.config.minProbabilityThreshold ? 1 : 0;
    if (predClass === s.finalLabel) correct += 1;
    brierSum += (p - s.finalLabel) * (p - s.finalLabel);
    logLossSum += -(s.finalLabel * Math.log(pSafe) + (1 - s.finalLabel) * Math.log(1 - pSafe));
    valPairs.push({ y: s.finalLabel, p });
  }

  nextModel.metrics = summarizeSampleCounts(store.samples, {
    ...createEmptyMetrics(),
    trainSamples: trainSet.length,
    valSamples: valSet.length,
    valAccuracyPct: Number(((correct / Math.max(1, valSet.length)) * 100).toFixed(1)),
    valBrierScore: Number((brierSum / Math.max(1, valSet.length)).toFixed(4)),
    valLogLoss: Number((logLossSum / Math.max(1, valSet.length)).toFixed(4)),
    valAucProxy: computeAucProxy(valPairs),
  });

  store.model = nextModel;
  store.labeledSinceLastRetrain = 0;
  persistStore(store);
  return getTensorLoopState();
}

export function scoreTensorSignal(req: TensorScoreRequest): TensorScoreResponse {
  const store = loadStore();
  const safeId =
    typeof req.id === 'string' && req.id.trim()
      ? req.id.trim().slice(0, 120)
      : `CONF-${Date.now()}`;
  const symbol =
    typeof req.symbol === 'string' && req.symbol.trim()
      ? req.symbol.trim().toUpperCase().slice(0, 32)
      : 'UNKNOWN';
  const direction: 'UP' | 'DOWN' = req.direction === 'DOWN' ? 'DOWN' : 'UP';
  const bar3Outcome = req.bar3Outcome === 'INVALIDATED' ? 'INVALIDATED' : 'VALID';
  const features = sanitizeTensorVector(req.features);

  const rawProb =
    store.model.trees.length > 0
      ? Number(sigmoid(predictLogit(store.model, features)).toFixed(4))
      : coldStartPriorProbability(features);

  const labeledSamples = store.samples.filter(
    (s) => s.finalLabel === 0 || s.finalLabel === 1
  ).length;
  const isEnforcing =
    store.config.enabled &&
    store.model.version > 0 &&
    labeledSamples >= store.config.minSamplesToEnforce;

  let decision: TensorDecision;
  let reason: string;
  if (bar3Outcome === 'INVALIDATED') {
    decision = 'BLOCKED_BAR3';
    reason = req.reason || '3-Bar-Regel nicht bestanden';
  } else if (!store.config.enabled) {
    decision = 'RELEASED';
    reason = `3/3 Bars valide (Tensor-Gate deaktiviert · p=${rawProb.toFixed(2)})`;
  } else if (!isEnforcing) {
    decision = 'SHADOW_PASSED';
    reason = `Shadow-Modus (${labeledSamples}/${store.config.minSamplesToEnforce} Labels) · p=${rawProb.toFixed(2)}`;
  } else if (rawProb >= store.config.minProbabilityThreshold) {
    decision = 'RELEASED';
    reason = `3/3 Bars + XGB v${store.model.version} OK (p=${rawProb.toFixed(2)} >= ${store.config.minProbabilityThreshold.toFixed(2)})`;
  } else {
    decision = 'BLOCKED_MODEL';
    reason = `XGB v${store.model.version} blockiert (p=${rawProb.toFixed(2)} < ${store.config.minProbabilityThreshold.toFixed(2)})`;
  }

  const record: TensorSampleRecord = {
    id: safeId,
    symbol,
    direction,
    createdAt: Date.now(),
    sourceLabel: (req.sourceLabel || 'Markt-Feed').slice(0, 64),
    headline: (req.headline || '').slice(0, 180),
    anchorPrice: sanitizeFiniteNumber(req.anchorPrice, 0, 0, 10_000_000),
    bar3Price: sanitizeFiniteNumber(req.bar3Price, 0, 0, 10_000_000),
    features,
    bar3Outcome,
    bar3MovePct: sanitizeFiniteNumber(req.bar3MovePct, 0, -90, 90),
    outcome15mPct: null,
    outcome15mPrice: null,
    outcomeRecordedAt: null,
    finalLabel: null,
    modelScoreAtDecision: rawProb,
    modelVersionAtDecision: store.model.version,
    decision,
    reason,
  };

  // Deduplicate by ID before inserting at front
  const existingIdx = store.samples.findIndex((s) => s.id === safeId);
  if (existingIdx !== -1) {
    store.samples[existingIdx] = { ...store.samples[existingIdx], ...record };
  } else {
    store.samples.unshift(record);
    if (store.samples.length > MAX_SAMPLES) {
      store.samples.length = MAX_SAMPLES;
    }
  }

  store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);
  persistStore(store);

  return {
    sampleId: safeId,
    probability: rawProb,
    threshold: store.config.minProbabilityThreshold,
    decision,
    isEnforcing,
    modelVersion: store.model.version,
    labeledSamples,
    minSamplesToEnforce: store.config.minSamplesToEnforce,
    reason,
  };
}

export function recordTensorOutcome(req: TensorOutcomeRequest): {
  ok: boolean;
  retrained: boolean;
  state: TensorLoopStateResponse;
} {
  const store = loadStore();
  const sampleId = typeof req.sampleId === 'string' ? req.sampleId.trim() : '';
  const sample = store.samples.find((s) => s.id === sampleId);
  if (!sample) {
    return { ok: false, retrained: false, state: getTensorLoopState() };
  }
  if (sample.finalLabel !== null) {
    return { ok: true, retrained: false, state: getTensorLoopState() };
  }

  const outcome15mPct = sanitizeFiniteNumber(req.outcome15mPct, 0, -90, 90);
  const outcome15mPrice = sanitizeFiniteNumber(req.outcome15mPrice, sample.bar3Price, 0, 10_000_000);
  sample.outcome15mPct = Number(outcome15mPct.toFixed(4));
  sample.outcome15mPrice = outcome15mPrice;
  sample.outcomeRecordedAt = Date.now();

  // Combined 2-stage label: valid if 3-bar check held AND 15m continuation stayed >= +0.10% (didn't collapse)
  const isPositive = sample.bar3Outcome === 'VALID' && outcome15mPct >= 0.1;
  sample.finalLabel = isPositive ? 1 : 0;

  store.labeledSinceLastRetrain += 1;
  store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);

  let retrained = false;
  if (
    store.model.metrics.labeledSamples >= Math.max(8, store.config.minSamplesToEnforce - 2) &&
    store.labeledSinceLastRetrain >= store.config.autoRetrainEveryNSamples
  ) {
    retrainTensorLoopModel();
    retrained = true;
  } else {
    persistStore(store);
  }

  return { ok: true, retrained, state: getTensorLoopState() };
}

function escapeCsvCell(raw: string | number | null): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  // Prevent CSV formula injection when opened in Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(str) && typeof raw === 'string' ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportTensorDatasetCsv(): string {
  const store = loadStore();
  const headers = [
    'id',
    'created_at_iso',
    'symbol',
    'direction',
    'source_label',
    ...TENSOR_FEATURE_NAMES,
    'bar3_outcome',
    'bar3_move_pct',
    'outcome_15m_pct',
    'model_score_at_decision',
    'model_version',
    'decision',
    'final_label',
  ];
  const rows = [headers.join(',')];
  for (const s of store.samples) {
    const f = sanitizeTensorVector(s.features);
    rows.push(
      [
        escapeCsvCell(s.id),
        escapeCsvCell(new Date(s.createdAt).toISOString()),
        escapeCsvCell(s.symbol),
        escapeCsvCell(s.direction),
        escapeCsvCell(s.sourceLabel),
        ...f.map((v) => v.toFixed(5)),
        escapeCsvCell(s.bar3Outcome),
        s.bar3MovePct.toFixed(4),
        s.outcome15mPct === null ? '' : s.outcome15mPct.toFixed(4),
        s.modelScoreAtDecision.toFixed(4),
        s.modelVersionAtDecision,
        escapeCsvCell(s.decision),
        s.finalLabel === null ? '' : s.finalLabel,
      ].join(',')
    );
  }
  return rows.join('\n');
}

export function exportTensorDatasetJson(): string {
  const store = loadStore();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      schemaVersion: 1,
      pythonHint:
        'df = pd.read_csv("omega_tensor_loop.csv"); X = df[feature_names]; y = df["final_label"].dropna()',
      featureNames: TENSOR_FEATURE_NAMES,
      featureLabels: TENSOR_FEATURE_LABELS,
      config: store.config,
      model: store.model,
      samples: store.samples,
    },
    null,
    2
  );
}
