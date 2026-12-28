/**
 * Builds the labeled training matrices from the observed OHLC lake.
 *
 *   npm run ml:dataset
 *
 * Every row is produced by the same TypeScript feature functions the live 30m
 * engine uses (`buildXgb30mFeatureVector`, `buildCandleSeqMatrix`,
 * `buildTensorVectorFromSignal`). No feature is reimplemented in Python.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ML_SCORED_SYMBOLS, ML_LABEL_MIN_ABS_FWD_RET } from '../../src/shared/mlContracts';
import { buildTensorVectorFromSignal } from '../../src/shared/tensorLoopContracts';
import type { OHLCVCandle } from '../../src/types/terminal';
import {
  buildCandleSeqMatrix,
  buildXgb30mFeatureVector,
} from '../../src/server/predictionFeatureEngine';
import { readLakeSeries } from '../../src/server/ohlcLake';

const DATASET_DIR = path.resolve(process.cwd(), 'data', 'ml', 'datasets');
const XGB_30M_FILE = path.join(DATASET_DIR, 'xgb_30m.jsonl');
const CANDLE_SEQ_FILE = path.join(DATASET_DIR, 'candle_seq.jsonl');
const XGB_BAR3_FILE = path.join(DATASET_DIR, 'xgb_bar3.jsonl');

const TF_MS = { '1m': 60_000, '5m': 300_000, '15m': 900_000 } as const;
const BAR3_MOVE_TRIGGER_PCT = 0.0008;
const BAR3_CONFIRM_HOLD_FRACTION = -0.0005;
const BAR3_HORIZON_BARS = 6;
const BAR3_OUTCOME_15M_BARS = 15;
const BAR3_MIN_ALIGNED_15M_PCT = 0.1;

interface XgbRow {
  ts: number;
  symbol: string;
  x: number[];
  y: 0 | 1;
  fwdRet: number;
}

interface SeqRow {
  ts: number;
  symbol: string;
  seq: number[][];
  mtf15: number;
  y: 0 | 1;
  fwdRet: number;
}

interface Bar3Row {
  ts: number;
  symbol: string;
  x: number[];
  y: 0 | 1;
  /** 2 = change_5m only looks back. The trainer skips older rows. */
  v: 2;
}

/** Bars that are fully closed at `cutoffMs` (bar open time + timeframe <= cutoff). */
function closedWindow(bars: OHLCVCandle[], timeframe: keyof typeof TF_MS, cutoffMs: number): OHLCVCandle[] {
  const tfMs = TF_MS[timeframe];
  let hi = bars.length - 1;
  while (hi >= 0 && bars[hi].time + tfMs > cutoffMs) hi -= 1;
  return hi < 0 ? [] : bars.slice(0, hi + 1);
}

function readLake(symbol: string, timeframe: keyof typeof TF_MS): OHLCVCandle[] {
  return readLakeSeries(symbol, timeframe)?.bars ?? [];
}

function writeJsonl(file: string, rows: unknown[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = rows.map((r) => JSON.stringify(r)).join('\n');
  fs.writeFileSync(file, body ? `${body}\n` : '', 'utf8');
}

function build30mRows(
  symbol: string,
  c5: OHLCVCandle[],
  c1: OHLCVCandle[],
  c15: OHLCVCandle[],
  btc5: OHLCVCandle[]
): { xgb: XgbRow[]; seq: SeqRow[] } {
  const xgb: XgbRow[] = [];
  const seq: SeqRow[] = [];

  for (let t = 0; t + BAR3_HORIZON_BARS < c5.length; t++) {
    const cutoff = c5[t].time + TF_MS['5m'];
    const w1 = closedWindow(c1, '1m', cutoff);
    const w15 = closedWindow(c15, '15m', cutoff);
    const w5 = c5.slice(0, t + 1);
    const btcWindow = closedWindow(btc5, '5m', cutoff);

    const x = buildXgb30mFeatureVector({
      symbol,
      c1: w1,
      c5: w5,
      c15: w15,
      btc5m: btcWindow,
      nowMs: cutoff,
    });
    if (!x) continue;

    const entryClose = c5[t].close;
    const exitClose = c5[t + BAR3_HORIZON_BARS].close;
    if (!(entryClose > 0) || !(exitClose > 0)) continue;
    const fwdRet = exitClose / entryClose - 1;
    if (!Number.isFinite(fwdRet) || Math.abs(fwdRet) < ML_LABEL_MIN_ABS_FWD_RET) continue;
    const y: 0 | 1 = fwdRet > 0 ? 1 : 0;
    const ts = cutoff;

    xgb.push({ ts, symbol, x, y, fwdRet: Number(fwdRet.toFixed(6)) });

    const matrix = buildCandleSeqMatrix(w5);
    if (matrix) {
      seq.push({ ts, symbol, seq: matrix, mtf15: x[2], y, fwdRet: Number(fwdRet.toFixed(6)) });
    }
  }

  return { xgb, seq };
}

/** Volume of bar `idx` versus the mean volume of the 20 bars before it. */
function relativeVolumeAt(bars: OHLCVCandle[], idx: number): number {
  const vol = Number(bars[idx]?.volume);
  if (!Number.isFinite(vol) || vol <= 0) return 1;
  let sum = 0;
  let count = 0;
  for (let i = Math.max(0, idx - 20); i < idx; i++) {
    const v = Number(bars[i].volume);
    if (Number.isFinite(v) && v > 0) {
      sum += v;
      count += 1;
    }
  }
  if (count === 0 || sum <= 0) return 1;
  return Math.min(10, vol / (sum / count));
}

/**
 * Historical 3-bar bootstrap: a ≥ 0.08% one-minute breakout, three confirmation
 * bars that hold the anchor tolerance, and a direction-aligned 15m continuation.
 */
function buildBar3Rows(symbol: string, c1: OHLCVCandle[]): Bar3Row[] {
  const rows: Bar3Row[] = [];

  for (let t = 1; t < c1.length; t++) {
    const anchorBar = c1[t];
    const prevClose = c1[t - 1]?.close;
    if (!(prevClose > 0) || !(anchorBar.close > 0)) continue;
    const moveFrac = anchorBar.close / prevClose - 1;
    if (!Number.isFinite(moveFrac) || Math.abs(moveFrac) < BAR3_MOVE_TRIGGER_PCT) continue;

    const dir = moveFrac > 0 ? 1 : -1;
    const anchor = anchorBar.close;
    const lastConfirm = t + 3;
    const outcomeIdx = lastConfirm + BAR3_OUTCOME_15M_BARS;
    if (outcomeIdx >= c1.length) continue;

    let valid = true;
    for (let k = t + 1; k <= lastConfirm; k++) {
      const close = c1[k].close;
      const threshold = anchor * (1 + dir * BAR3_CONFIRM_HOLD_FRACTION);
      if (!Number.isFinite(close) || (dir > 0 ? close < threshold : close > threshold)) {
        valid = false;
        break;
      }
    }

    const bar2 = c1[t + 2].close;
    const bar3 = c1[t + 3].close;
    const aligned = (close: number, ref: number) => dir * ((close - ref) / ref) * 100;
    const moveBar2Pct = aligned(bar2, anchor);
    const moveBar3Pct = aligned(bar3, anchor);
    const stepBar3Pct = dir * ((bar3 - bar2) / bar2) * 100;

    let maxFav = 0;
    let maxAdv = 0;
    for (let k = t + 1; k <= lastConfirm; k++) {
      const pct = aligned(c1[k].close, anchor);
      if (!Number.isFinite(pct)) continue;
      if (pct > maxFav) maxFav = pct;
      if (pct < maxAdv) maxAdv = pct;
    }

    const rvol = relativeVolumeAt(c1, lastConfirm);

    // Live, this is the 5-minute change already known when the signal fires, so only look back.
    const change5mPct =
      t >= 5 && c1[t - 5].close > 0 ? dir * ((anchor - c1[t - 5].close) / c1[t - 5].close) * 100 : 0;
    const change24hPct =
      t >= 1440 && c1[t - 1440].close > 0
        ? dir * ((anchor - c1[t - 1440].close) / c1[t - 1440].close) * 100
        : 0;
    const outcome15mAlignedPct = aligned(c1[outcomeIdx].close, anchor);

    const x = buildTensorVectorFromSignal({
      direction: dir > 0 ? 'UP' : 'DOWN',
      moveBar3Pct,
      moveBar2Pct,
      stepBar3Pct,
      maxFavorablePct: maxFav,
      maxAdversePct: maxAdv,
      rvol,
      change5mAlignedPct: change5mPct,
      change24hAlignedPct: Number.isFinite(change24hPct) ? change24hPct : 0,
      elapsedConfirmSec: 180,
      isClosedCandle: true,
      sourceLabel: 'KRAKEN',
      timestampMs: c1[lastConfirm].time,
    });

    if (!x.every((v) => Number.isFinite(v))) continue;
    const y: 0 | 1 = valid && outcome15mAlignedPct >= BAR3_MIN_ALIGNED_15M_PCT ? 1 : 0;
    rows.push({ ts: c1[lastConfirm].time, symbol, x, y, v: 2 });
  }

  return rows;
}

function main(): void {
  const btc5 = readLake('BTC/USD', '5m');
  const xgbRows: XgbRow[] = [];
  const seqRows: SeqRow[] = [];
  const bar3Rows: Bar3Row[] = [];

  for (const symbol of ML_SCORED_SYMBOLS) {
    const c5 = readLake(symbol, '5m');
    const c1 = readLake(symbol, '1m');
    const c15 = readLake(symbol, '15m');
    if (!c5.length) {
      console.log(`[ml:dataset] ${symbol}: kein 5m-Lake — übersprungen`);
      continue;
    }

    const built = build30mRows(symbol, c5, c1, c15, btc5);
    xgbRows.push(...built.xgb);
    seqRows.push(...built.seq);

    const bar3 = buildBar3Rows(symbol, c1);
    bar3Rows.push(...bar3);

    console.log(
      `[ml:dataset] ${symbol}: ${c5.length}x5m ${c1.length}x1m ${c15.length}x15m -> ${built.xgb.length} 30m-Zeilen, ${built.seq.length} Sequenzen, ${bar3.length} 3-Bar-Zeilen`
    );
  }

  xgbRows.sort((a, b) => a.ts - b.ts);
  seqRows.sort((a, b) => a.ts - b.ts);
  bar3Rows.sort((a, b) => a.ts - b.ts);

  writeJsonl(XGB_30M_FILE, xgbRows);
  writeJsonl(CANDLE_SEQ_FILE, seqRows);
  writeJsonl(XGB_BAR3_FILE, bar3Rows);

  const positives = xgbRows.filter((r) => r.y === 1).length;
  console.log(`[ml:dataset] xgb_30m.jsonl: ${xgbRows.length} Zeilen (${positives} positiv)`);
  console.log(`[ml:dataset] candle_seq.jsonl: ${seqRows.length} Zeilen`);
  console.log(`[ml:dataset] xgb_bar3.jsonl: ${bar3Rows.length} Zeilen`);

  if (xgbRows.length < 400) {
    console.log('[ml:dataset] WARNUNG: weniger als 400 30m-Zeilen — Gate verlangt >= 80 Validierungszeilen');
  }
  if (bar3Rows.length < 80) {
    console.log('[ml:dataset] WARNUNG: weniger als 80 3-Bar-Zeilen — Closed Loop bleibt im Shadow-Modus');
  }
}

main();
