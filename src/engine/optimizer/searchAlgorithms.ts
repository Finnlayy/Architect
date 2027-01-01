import type { OptimizerAlgorithmId } from '../../types/terminal';
import type {
  CandidateScoreTuple,
  OptimizerParamBoundV2,
  OptimizerParamsMap,
} from '../../types/optimizerContracts';
import {
  getActiveBounds,
  reconstructParamsFromActiveVector,
  snapValueToBound,
} from './candidateModel';
import {
  compareCandidateTuples,
  isBetterTuple,
  tupleToSurrogateScalar,
} from './feasibilityOrder';

export const BO_HARD_EVAL_CAP = 180;

export function createDeterministicRng(seed: number): () => number {
  let state = (Math.floor(seed) || 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SearchEvalContext {
  evaluateParams: (params: OptimizerParamsMap) => CandidateScoreTuple;
  canConsumeEval: () => boolean;
  shouldAbort: () => boolean;
  onYieldTick?: () => void;
}

export interface SearchRunOutcome {
  algorithm: OptimizerAlgorithmId;
  seed: number;
  bestParams: OptimizerParamsMap;
  bestTuple: CandidateScoreTuple;
  history: number[];
  realEvalsAttempted: number;
  aborted: boolean;
  budgetExhausted: boolean;
  boCapApplied?: number;
  elapsedMs: number;
}

function randomActiveVec(rng: () => number, activeBounds: OptimizerParamBoundV2[]): number[] {
  return activeBounds.map((b) => {
    const raw = b.min + rng() * (b.max - b.min);
    return snapValueToBound(raw, b);
  });
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function choleskyLower(matrix: number[][]): number[][] | null {
  const n = matrix.length;
  const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = 0;
      for (let k = 0; k < j; k++) sum += L[i][k] * L[j][k];
      if (i === j) {
        const val = matrix[i][i] - sum;
        if (val <= 1e-12 || !Number.isFinite(val)) return null;
        L[i][j] = Math.sqrt(val);
      } else {
        L[i][j] = (matrix[i][j] - sum) / L[j][j];
      }
    }
  }
  return L;
}

function solveTriangular(L: number[][], b: number[], upper: boolean): number[] {
  const n = L.length;
  const out = new Array<number>(n).fill(0);
  if (!upper) {
    for (let i = 0; i < n; i++) {
      let sum = b[i];
      for (let k = 0; k < i; k++) sum -= L[i][k] * out[k];
      out[i] = sum / L[i][i];
    }
  } else {
    for (let i = n - 1; i >= 0; i--) {
      let sum = b[i];
      for (let k = i + 1; k < n; k++) sum -= L[k][i] * out[k];
      out[i] = sum / L[i][i];
    }
  }
  return out;
}

/**
 * Executes any of the 5 algorithms (ESG, GA, SA, PSO, BO) with:
 * - Parameter locks strictly enforced (locked dims never mutated)
 * - 0 active dimensions => single deterministic baseline evaluation (zero loops, zero div-by-zero)
 * - Feasibility-first ordering (`FEASIBLE` always beats `INFEASIBLE`)
 * - Deterministic injected RNG, global budget cap, and cooperative mid-algorithm abort
 */
export function runLockedSearchAlgorithm(params: {
  algorithm: OptimizerAlgorithmId;
  allBounds: OptimizerParamBoundV2[];
  baselineParams: OptimizerParamsMap;
  algoBudget: number;
  seed: number;
  ctx: SearchEvalContext;
}): SearchRunOutcome {
  const t0 = Date.now();
  const { algorithm, allBounds, baselineParams, algoBudget, seed, ctx } = params;
  const activeBounds = getActiveBounds(allBounds);
  const rng = createDeterministicRng(seed);

  let attempted = 0;
  let aborted = false;
  let budgetExhausted = false;
  let bestParams: OptimizerParamsMap = reconstructParamsFromActiveVector([], allBounds, baselineParams);
  let bestTuple: CandidateScoreTuple | null = null;
  const history: number[] = [];

  const evalVec = (activeVec: number[]): CandidateScoreTuple | null => {
    if (ctx.shouldAbort()) {
      aborted = true;
      return null;
    }
    if (attempted >= algoBudget || !ctx.canConsumeEval()) {
      budgetExhausted = true;
      return null;
    }
    attempted++;
    const full = reconstructParamsFromActiveVector(activeVec, allBounds, baselineParams);
    const tuple = ctx.evaluateParams(full);
    if (isBetterTuple(tuple, bestTuple)) {
      bestTuple = tuple;
      bestParams = full;
    }
    if (attempted % 10 === 0) ctx.onYieldTick?.();
    return tuple;
  };

  // Zero active dimensions => single baseline evaluation, no loop, no division by zero
  if (activeBounds.length === 0) {
    const t = evalVec([]);
    const finalTuple = t ?? ctx.evaluateParams(bestParams);
    return {
      algorithm,
      seed,
      bestParams,
      bestTuple: finalTuple,
      history: [Number.isFinite(finalTuple.objectiveScore) ? finalTuple.objectiveScore : 0],
      realEvalsAttempted: attempted,
      aborted,
      budgetExhausted,
      elapsedMs: Math.max(1, Date.now() - t0),
    };
  }

  const d = activeBounds.length;
  const recordHistory = () => {
    if (!bestTuple) return;
    history.push(
      bestTuple.feasible && Number.isFinite(bestTuple.objectiveScore)
        ? Number(bestTuple.objectiveScore.toFixed(4))
        : Number((-1 + bestTuple.feasibilityProgress).toFixed(4))
    );
  };

  if (algorithm === 'ESG') {
    const popSize = Math.max(6, Math.min(28, Math.floor(algoBudget / 3)));
    const pop: number[][] = Array.from({ length: popSize }, () => randomActiveVec(rng, activeBounds));
    const tuples: CandidateScoreTuple[] = [];
    for (const v of pop) {
      const t = evalVec(v);
      if (!t) break;
      tuples.push(t);
    }
    recordHistory();

    while (!aborted && !budgetExhausted && attempted < algoBudget && tuples.length >= 2) {
      const order = tuples.map((t, i) => ({ t, i })).sort((a, b) => compareCandidateTuples(b.t, a.t));
      const eliteCount = Math.max(2, Math.floor(order.length * 0.25));
      for (let idx = 0; idx < order.length && attempted < algoBudget; idx++) {
        const leaderIdx = order[Math.floor(rng() * eliteCount)].i;
        const memberIdx = order[idx].i;
        const nextVec = pop[memberIdx].map((val, k) => {
          const b = activeBounds[k];
          const pull = val + rng() * 0.65 * (pop[leaderIdx][k] - val);
          const jitter = (rng() - 0.5) * b.step * 2;
          return snapValueToBound(pull + jitter, b);
        });
        const nextTuple = evalVec(nextVec);
        if (!nextTuple) break;
        if (compareCandidateTuples(nextTuple, tuples[memberIdx]) > 0) {
          pop[memberIdx] = nextVec;
          tuples[memberIdx] = nextTuple;
        }
      }
      recordHistory();
    }
  } else if (algorithm === 'GA') {
    const popSize = Math.max(6, Math.min(24, Math.floor(algoBudget / 3)));
    let pop: number[][] = Array.from({ length: popSize }, () => randomActiveVec(rng, activeBounds));
    let tuples: CandidateScoreTuple[] = [];
    for (const v of pop) {
      const t = evalVec(v);
      if (!t) break;
      tuples.push(t);
    }
    recordHistory();

    while (!aborted && !budgetExhausted && attempted < algoBudget && tuples.length >= 2) {
      const pickParent = () => {
        const a = Math.floor(rng() * tuples.length);
        const b = Math.floor(rng() * tuples.length);
        return compareCandidateTuples(tuples[a], tuples[b]) >= 0 ? pop[a] : pop[b];
      };
      const nextPop: number[][] = [];
      const nextTuples: CandidateScoreTuple[] = [];
      while (nextPop.length < pop.length && attempted < algoBudget) {
        const p1 = pickParent();
        const p2 = pickParent();
        const child = p1.map((v, k) => {
          const b = activeBounds[k];
          let gene = rng() < 0.5 ? v : p2[k];
          if (rng() < 0.25) gene += (rng() - 0.5) * b.step * 4;
          return snapValueToBound(gene, b);
        });
        const ct = evalVec(child);
        if (!ct) break;
        nextPop.push(child);
        nextTuples.push(ct);
      }
      if (nextPop.length > 0) {
        pop = nextPop;
        tuples = nextTuples;
      }
      recordHistory();
    }
  } else if (algorithm === 'SA') {
    const restarts = Math.min(3, Math.max(1, Math.floor(algoBudget / 12)));
    const perRestart = Math.max(1, Math.floor(algoBudget / restarts));
    for (let r = 0; r < restarts && !aborted && !budgetExhausted; r++) {
      let curr = randomActiveVec(rng, activeBounds);
      let currTuple = evalVec(curr);
      if (!currTuple) break;
      let temp = 2.0;
      for (let step = 0; step < perRestart - 1 && !aborted && !budgetExhausted; step++) {
        const k = Math.floor(rng() * d);
        const b = activeBounds[k];
        const dir = rng() < 0.5 ? -1 : 1;
        const neighbor = [...curr];
        neighbor[k] = snapValueToBound(neighbor[k] + dir * b.step * (rng() < 0.75 ? 1 : 2), b);
        const nTuple = evalVec(neighbor);
        if (!nTuple) break;
        const cmp = compareCandidateTuples(nTuple, currTuple);
        const accept =
          cmp > 0 ||
          (nTuple.feasible === currTuple.feasible &&
            rng() < Math.exp(clamp((tupleToSurrogateScalar(nTuple) - tupleToSurrogateScalar(currTuple)) / temp, -50, 0)));
        if (accept) {
          curr = neighbor;
          currTuple = nTuple;
        }
        temp = Math.max(0.05, temp * 0.985);
        if (step % Math.max(1, Math.floor(perRestart / 8)) === 0) recordHistory();
      }
    }
  } else if (algorithm === 'PSO') {
    const popSize = Math.max(6, Math.min(20, Math.floor(algoBudget / 3)));
    const toActive = (u: number[]) =>
      u.map((x, k) => snapValueToBound(activeBounds[k].min + clamp(x, 0, 1) * (activeBounds[k].max - activeBounds[k].min), activeBounds[k]));
    const pos = Array.from({ length: popSize }, () => Array.from({ length: d }, () => rng()));
    const vel = Array.from({ length: popSize }, () => Array.from({ length: d }, () => (rng() - 0.5) * 0.1));
    const pBestPos = pos.map((p) => [...p]);
    const pBestTuple: CandidateScoreTuple[] = [];
    let gBestPos = [...pos[0]];
    let gBestTuple: CandidateScoreTuple | null = null;

    for (let i = 0; i < popSize; i++) {
      const t = evalVec(toActive(pos[i]));
      if (!t) break;
      pBestTuple.push(t);
      if (isBetterTuple(t, gBestTuple)) {
        gBestTuple = t;
        gBestPos = [...pos[i]];
      }
    }
    recordHistory();

    while (!aborted && !budgetExhausted && attempted < algoBudget && pBestTuple.length > 0) {
      for (let i = 0; i < pBestTuple.length && attempted < algoBudget; i++) {
        for (let k = 0; k < d; k++) {
          vel[i][k] = clamp(
            0.7 * vel[i][k] + 1.4 * rng() * (pBestPos[i][k] - pos[i][k]) + 1.4 * rng() * (gBestPos[k] - pos[i][k]),
            -0.25,
            0.25
          );
          pos[i][k] = clamp(pos[i][k] + vel[i][k], 0, 1);
        }
        const t = evalVec(toActive(pos[i]));
        if (!t) break;
        if (compareCandidateTuples(t, pBestTuple[i]) > 0) {
          pBestTuple[i] = t;
          pBestPos[i] = [...pos[i]];
        }
        if (isBetterTuple(t, gBestTuple)) {
          gBestTuple = t;
          gBestPos = [...pos[i]];
        }
      }
      recordHistory();
    }
  } else {
    // BO with logged hard cap (BO_HARD_EVAL_CAP)
    const boCap = Math.min(BO_HARD_EVAL_CAP, algoBudget);
    const nInit = Math.max(4, Math.min(14, Math.floor(boCap / 2)));
    const ranges = activeBounds.map((b) => Math.max(1e-9, b.max - b.min));
    const X: number[][] = [];
    const y: number[] = [];

    for (let i = 0; i < nInit && attempted < boCap; i++) {
      const v = randomActiveVec(rng, activeBounds);
      const t = evalVec(v);
      if (!t) break;
      X.push(v);
      y.push(tupleToSurrogateScalar(t));
    }
    recordHistory();

    const rbf = (a: number[], b: number[]) => {
      let sq = 0;
      for (let k = 0; k < d; k++) {
        const diff = (a[k] - b[k]) / ranges[k];
        sq += diff * diff;
      }
      return Math.exp(-0.5 * sq);
    };

    while (!aborted && !budgetExhausted && attempted < boCap && X.length >= 2) {
      const m = X.length;
      const K = Array.from({ length: m }, (_, i) =>
        Array.from({ length: m }, (_, j) => rbf(X[i], X[j]) + (i === j ? 1e-4 : 0))
      );
      const L = choleskyLower(K);
      const alpha = L ? solveTriangular(L, solveTriangular(L, y, false), true) : null;
      const pool = Array.from({ length: 32 }, () => randomActiveVec(rng, activeBounds));
      let bestCand = pool[0];
      let bestUcb = -Infinity;
      for (const cand of pool) {
        const kStar = X.map((xi) => rbf(cand, xi));
        let mu = 0;
        let variance = 0.25;
        if (L && alpha) {
          for (let j = 0; j < m; j++) mu += kStar[j] * alpha[j];
          const v = solveTriangular(L, kStar, false);
          variance = Math.max(0, 1 - v.reduce((s, val) => s + val * val, 0));
        }
        const ucb = mu + 2.2 * Math.sqrt(variance);
        if (ucb > bestUcb) {
          bestUcb = ucb;
          bestCand = cand;
        }
      }
      const nextT = evalVec(bestCand);
      if (!nextT) break;
      X.push(bestCand);
      y.push(tupleToSurrogateScalar(nextT));
      recordHistory();
    }

    return {
      algorithm,
      seed,
      bestParams,
      bestTuple: bestTuple ?? ctx.evaluateParams(bestParams),
      history,
      realEvalsAttempted: attempted,
      aborted,
      budgetExhausted,
      boCapApplied: boCap,
      elapsedMs: Math.max(1, Date.now() - t0),
    };
  }

  return {
    algorithm,
    seed,
    bestParams,
    bestTuple: bestTuple ?? ctx.evaluateParams(bestParams),
    history,
    realEvalsAttempted: attempted,
    aborted,
    budgetExhausted,
    elapsedMs: Math.max(1, Date.now() - t0),
  };
}
