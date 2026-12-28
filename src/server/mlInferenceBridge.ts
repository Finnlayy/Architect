import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  CANDLE_SEQ_BAR_FEATURES,
  CANDLE_SEQ_STEPS,
  ML_MODEL_IDS,
  ML_SCORED_SYMBOLS,
  XGB_30M_FEATURE_COUNT,
  emptyMlScoreResponse,
  isFiniteMatrix,
  isFiniteNumberArray,
  parseMlScoreResponse,
  type MlArtifactMetrics,
  type MlModelId,
  type MlScoreRequest,
  type MlScoreResponse,
} from '../shared/mlContracts';
import { TENSOR_FEATURE_COUNT } from '../shared/tensorLoopContracts';

/**
 * Fail-closed bridge to the local Python ML runtime.
 *
 * Every caller gets an `MlScoreResponse`. Timeouts, a missing interpreter, a
 * missing artifact, invalid JSON or a non-zero exit all degrade to
 * `{ ok: false, pUp: null }` and never throw into a route or a forecast.
 */

export const ML_DATA_DIR = path.resolve(process.cwd(), 'data', 'ml');
export const ML_RUNTIME_PATH = path.join(ML_DATA_DIR, 'runtime.json');
export const ML_MODELS_DIR = path.join(ML_DATA_DIR, 'models');
export const ML_DATASETS_DIR = path.join(ML_DATA_DIR, 'datasets');
export const ML_SCRIPTS_DIR = path.resolve(process.cwd(), 'scripts', 'ml');
export const ML_INFER_SCRIPT = path.join(ML_SCRIPTS_DIR, 'infer_models.py');

export const ML_ARTIFACT_FILES: Record<MlModelId, string> = {
  xgb_30m: path.join(ML_MODELS_DIR, 'xgb_30m.json'),
  candle_seq_net: path.join(ML_MODELS_DIR, 'candle_seq.pt'),
  xgb_bar3: path.join(ML_MODELS_DIR, 'xgb_bar3.json'),
};

export const ML_METRICS_FILES: Record<MlModelId, string> = {
  xgb_30m: path.join(ML_MODELS_DIR, 'xgb_30m.metrics.json'),
  candle_seq_net: path.join(ML_MODELS_DIR, 'candle_seq.metrics.json'),
  xgb_bar3: path.join(ML_MODELS_DIR, 'xgb_bar3.metrics.json'),
};

/** Default timeout for a booster score (plan contract). */
const DEFAULT_INFER_TIMEOUT_MS = 4000;
/** Torch has to import cold for the sequence net, so it gets a larger budget. */
const SEQUENCE_INFER_TIMEOUT_MS = 12_000;

function timeoutFor(model: MlModelId): number {
  const env = Number(process.env.ML_INFER_TIMEOUT_MS);
  const base =
    model === 'candle_seq_net' ? SEQUENCE_INFER_TIMEOUT_MS : DEFAULT_INFER_TIMEOUT_MS;
  return Number.isFinite(env) && env > 0 ? Math.max(env, base) : base;
}

interface RuntimeConfig {
  python: string;
}

export function readMlRuntime(): RuntimeConfig | null {
  try {
    if (!fs.existsSync(ML_RUNTIME_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(ML_RUNTIME_PATH, 'utf8')) as Partial<RuntimeConfig>;
    if (typeof parsed?.python !== 'string' || !parsed.python.trim()) return null;
    return { python: parsed.python.trim() };
  } catch {
    return null;
  }
}

export function writeMlRuntime(pythonPath: string): RuntimeConfig {
  const cfg: RuntimeConfig = { python: pythonPath };
  fs.mkdirSync(ML_DATA_DIR, { recursive: true });
  fs.writeFileSync(ML_RUNTIME_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  reason: string;
}

function runPython(
  pythonPath: string,
  args: string[],
  stdinPayload: string,
  timeoutMs: number
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      pythonPath,
      args,
      { timeout: timeoutMs, maxBuffer: 1_000_000, cwd: process.cwd() },
      (error, stdout, stderr) => {
        const out = String(stdout || '');
        const errOut = String(stderr || '');
        if (error) {
          const killed = Boolean((error as NodeJS.ErrnoException & { killed?: boolean }).killed);
          const code = (error as NodeJS.ErrnoException & { code?: string | number }).code;
          const reason = killed
            ? `Inferenz-Timeout nach ${timeoutMs} ms`
            : code === 'ENOENT'
              ? `Python-Interpreter nicht gefunden: ${pythonPath}`
              : `Python-Exit ${String(code)}: ${errOut.trim().split('\n').slice(-1)[0] || error.message}`;
          resolve({ ok: false, stdout: out, stderr: errOut, reason });
          return;
        }
        resolve({ ok: true, stdout: out, stderr: errOut, reason: '' });
      }
    ).stdin?.end(stdinPayload);
  });
}

function parseStdout(model: MlModelId, stdout: string): MlScoreResponse {
  const trimmed = stdout.trim();
  if (!trimmed) return emptyMlScoreResponse(model, 'ML-Bridge lieferte keine Ausgabe');
  // The scorer writes exactly one JSON line; be tolerant about leading log noise.
  const line = trimmed.split('\n').filter((l) => l.trim().startsWith('{')).slice(-1)[0];
  if (!line) return emptyMlScoreResponse(model, 'ML-Bridge lieferte kein JSON');
  try {
    return parseMlScoreResponse(model, JSON.parse(line));
  } catch {
    return emptyMlScoreResponse(model, 'ML-Bridge lieferte ungültiges JSON');
  }
}

async function infer(model: MlModelId, payload: MlScoreRequest): Promise<MlScoreResponse> {
  const runtime = readMlRuntime();
  if (!runtime) {
    return emptyMlScoreResponse(model, 'ML-Runtime fehlt (data/ml/runtime.json)');
  }
  if (!fs.existsSync(runtime.python)) {
    return emptyMlScoreResponse(model, `ML-Interpreter fehlt: ${runtime.python}`);
  }
  if (!fs.existsSync(ML_INFER_SCRIPT)) {
    return emptyMlScoreResponse(model, 'ML-Inferenzskript fehlt (scripts/ml/infer_models.py)');
  }
  // Fast pre-check so an unaccepted or missing artifact never costs a process spawn.
  if (!fs.existsSync(ML_ARTIFACT_FILES[model])) {
    return emptyMlScoreResponse(
      model,
      `Artefakt fehlt: ${path.relative(process.cwd(), ML_ARTIFACT_FILES[model])}`
    );
  }
  const metrics = readMlMetrics(model);
  if (!metrics) {
    return emptyMlScoreResponse(model, 'Metriken fehlen — Gate nicht nachweisbar');
  }
  if (metrics.accepted !== true) {
    return emptyMlScoreResponse(model, 'Walk-Forward-Gate nicht bestanden');
  }
  const execution = await runPython(
    runtime.python,
    [ML_INFER_SCRIPT],
    `${JSON.stringify(payload)}\n`,
    timeoutFor(model)
  );
  if (!execution.ok) return emptyMlScoreResponse(model, execution.reason);
  return parseStdout(model, execution.stdout);
}

export async function scoreXgb30m(features: number[]): Promise<MlScoreResponse> {
  if (!isFiniteNumberArray(features, XGB_30M_FEATURE_COUNT)) {
    return emptyMlScoreResponse('xgb_30m', `Feature-Vektor muss ${XGB_30M_FEATURE_COUNT} endliche Zahlen haben`);
  }
  return infer('xgb_30m', { model: 'xgb_30m', features });
}

export async function scoreCandleSeq(seq: number[][]): Promise<MlScoreResponse> {
  if (!isFiniteMatrix(seq, CANDLE_SEQ_STEPS, CANDLE_SEQ_BAR_FEATURES)) {
    return emptyMlScoreResponse(
      'candle_seq_net',
      `Sequenz muss ${CANDLE_SEQ_STEPS}x${CANDLE_SEQ_BAR_FEATURES} endliche Zahlen haben`
    );
  }
  return infer('candle_seq_net', { model: 'candle_seq_net', seq });
}

export async function scoreBar3(features: number[]): Promise<MlScoreResponse> {
  if (!isFiniteNumberArray(features, TENSOR_FEATURE_COUNT)) {
    return emptyMlScoreResponse('xgb_bar3', `Feature-Vektor muss ${TENSOR_FEATURE_COUNT} endliche Zahlen haben`);
  }
  return infer('xgb_bar3', { model: 'xgb_bar3', features });
}

export type MlTrainTarget = 'xgb_30m' | 'candle_seq' | 'xgb_bar3';

export interface MlTrainResult {
  ok: boolean;
  target: MlTrainTarget;
  accepted: boolean;
  reason: string;
  metrics: MlArtifactMetrics | null;
}

const TRAIN_SCRIPTS: Record<MlTrainTarget, string> = {
  xgb_30m: 'train_xgb_30m.py',
  candle_seq: 'train_candle_seq.py',
  xgb_bar3: 'train_xgb_bar3.py',
};

const TRAIN_METRICS_FILE: Record<MlTrainTarget, string> = {
  xgb_30m: ML_METRICS_FILES.xgb_30m,
  candle_seq: ML_METRICS_FILES.candle_seq_net,
  xgb_bar3: ML_METRICS_FILES.xgb_bar3,
};

export function readMlMetrics(model: MlModelId): MlArtifactMetrics | null {
  try {
    const file = ML_METRICS_FILES[model];
    if (!fs.existsSync(file)) return null;
    const metrics = JSON.parse(fs.readFileSync(file, 'utf8')) as MlArtifactMetrics & { dataVersion?: number };
    // A 3-bar model from before data version 2 was trained on prices after the decision.
    if (model === 'xgb_bar3' && metrics.dataVersion !== 2) metrics.accepted = false;
    return metrics;
  } catch {
    return null;
  }
}

/**
 * Runs one Python trainer and reports the gate decision from its metrics file.
 * Training is a CLI / closed-loop concern; `/api/prediction/30m` never calls it.
 */
export async function runMlTrainer(
  target: MlTrainTarget,
  timeoutMs = 15 * 60_000
): Promise<MlTrainResult> {
  const runtime = readMlRuntime();
  if (!runtime) {
    return { ok: false, target, accepted: false, reason: 'ML-Runtime fehlt (data/ml/runtime.json)', metrics: null };
  }
  const script = path.join(ML_SCRIPTS_DIR, TRAIN_SCRIPTS[target]);
  if (!fs.existsSync(script)) {
    return { ok: false, target, accepted: false, reason: `Trainingsskript fehlt: ${script}`, metrics: null };
  }
  const execution = await runPython(runtime.python, [script], '', timeoutMs);
  const metricsFile = TRAIN_METRICS_FILE[target];
  let metrics: MlArtifactMetrics | null = null;
  try {
    if (fs.existsSync(metricsFile)) {
      metrics = JSON.parse(fs.readFileSync(metricsFile, 'utf8')) as MlArtifactMetrics;
    }
  } catch {
    metrics = null;
  }
  if (!execution.ok) {
    return {
      ok: false,
      target,
      accepted: false,
      reason: execution.reason,
      metrics,
    };
  }
  return {
    ok: true,
    target,
    accepted: metrics?.accepted === true,
    reason: metrics?.accepted ? 'Walk-Forward-Gate bestanden' : 'Walk-Forward-Gate nicht bestanden',
    metrics,
  };
}

export interface MlModelStatus {
  model: MlModelId;
  artifactExists: boolean;
  metricsExists: boolean;
  accepted: boolean;
  trainedAt: string | null;
  metrics: MlArtifactMetrics | null;
  reason: string;
}

export interface MlStatus {
  generatedAt: number;
  runtimePresent: boolean;
  runtimePython: string | null;
  runtimePythonExists: boolean;
  inferScriptPresent: boolean;
  scoredSymbols: readonly string[];
  models: Record<MlModelId, MlModelStatus>;
  live: boolean;
}

/** Artifact / gate status only — never model weights. */
export function getMlStatus(): MlStatus {
  const runtime = readMlRuntime();
  const models = {} as Record<MlModelId, MlModelStatus>;
  for (const model of ML_MODEL_IDS) {
    const artifactPath = ML_ARTIFACT_FILES[model];
    const artifactExists = fs.existsSync(artifactPath);
    const metrics = readMlMetrics(model);
    const accepted = artifactExists && metrics?.accepted === true;
    const reason = !runtime
      ? 'ML-Runtime fehlt'
      : !fs.existsSync(runtime.python)
        ? 'ML-Interpreter fehlt'
        : !artifactExists
          ? `Artefakt fehlt: ${path.relative(process.cwd(), artifactPath)}`
          : !metrics
            ? 'Metriken fehlen — Gate nicht nachweisbar'
            : metrics.accepted
              ? 'Walk-Forward-Gate bestanden'
              : 'Walk-Forward-Gate nicht bestanden';
    models[model] = {
      model,
      artifactExists,
      metricsExists: metrics !== null,
      accepted,
      trainedAt: metrics?.trainedAt ?? null,
      metrics,
      reason,
    };
  }
  return {
    generatedAt: Date.now(),
    runtimePresent: runtime !== null,
    runtimePython: runtime?.python ?? null,
    runtimePythonExists: runtime ? fs.existsSync(runtime.python) : false,
    inferScriptPresent: fs.existsSync(ML_INFER_SCRIPT),
    scoredSymbols: ML_SCORED_SYMBOLS,
    models,
    live: runtime !== null && Object.values(models).some((m) => m.accepted),
  };
}
