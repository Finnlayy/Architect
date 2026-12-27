import fs from 'node:fs';
import path from 'node:path';
import { mlSymbolFileKey, type MlModelId } from '../shared/mlContracts';
import type { OHLCVCandle } from '../types/terminal';

/**
 * Local lake of *observed* exchange candles.
 *
 * Only `isSynthetic === false` series may enter the lake: the training matrix is
 * never allowed to learn from fallback or generated candles.
 */

export const ML_LAKE_DIR = path.resolve(process.cwd(), 'data', 'ml', 'ohlc');
export const MLBASE_DIR = path.resolve(process.cwd(), 'data', 'ml');

export type LakeTimeframe = '1m' | '5m' | '15m';

export const LAKE_TIMEFRAMES: LakeTimeframe[] = ['1m', '5m', '15m'];

export interface LakeSeriesFile {
  symbol: string;
  timeframe: LakeTimeframe;
  dataOrigin: 'OBSERVED';
  isSynthetic: false;
  source: string;
  collectedAt: number;
  bars: OHLCVCandle[];
}

export function lakeFilePath(symbol: string, timeframe: LakeTimeframe): string {
  return path.join(ML_LAKE_DIR, `${mlSymbolFileKey(symbol)}_${timeframe}.json`);
}

function isFiniteOhlc(bar: OHLCVCandle): boolean {
  return (
    Number.isFinite(bar.time) &&
    Number.isFinite(bar.open) &&
    Number.isFinite(bar.high) &&
    Number.isFinite(bar.low) &&
    Number.isFinite(bar.close) &&
    bar.close > 0 &&
    bar.open > 0 &&
    bar.high >= bar.low &&
    bar.high > 0 &&
    bar.low > 0
  );
}

/**
 * Keeps finite bars with `close > 0` and strictly increasing timestamps.
 * Duplicate timestamps keep the later bar (a refreshed close), never both.
 */
export function sanitizeObservedBars(raw: OHLCVCandle[]): OHLCVCandle[] {
  if (!Array.isArray(raw)) return [];
  const sorted = raw
    .filter((b) => b && isFiniteOhlc(b))
    .map((b) => ({
      time: Number(b.time),
      open: Number(b.open),
      high: Number(b.high),
      low: Number(b.low),
      close: Number(b.close),
      volume: Number.isFinite(Number(b.volume)) && Number(b.volume) >= 0 ? Number(b.volume) : 0,
    }))
    .sort((a, b) => a.time - b.time);

  const out: OHLCVCandle[] = [];
  for (const bar of sorted) {
    const prev = out[out.length - 1];
    if (prev && prev.time === bar.time) {
      out[out.length - 1] = bar;
      continue;
    }
    out.push(bar);
  }
  return out;
}

/**
 * Drops the still-forming last bar using the timeframe duration.
 */
export function dropUnfinishedBar(
  bars: OHLCVCandle[],
  timeframe: LakeTimeframe,
  nowMs = Date.now()
): OHLCVCandle[] {
  if (!bars.length) return bars;
  const tfMs = timeframe === '1m' ? 60_000 : timeframe === '5m' ? 300_000 : 900_000;
  const last = bars[bars.length - 1];
  return last.time + tfMs > nowMs ? bars.slice(0, -1) : bars;
}

export interface LakeWriteInput {
  symbol: string;
  timeframe: LakeTimeframe;
  bars: OHLCVCandle[];
  source: string;
  isSynthetic: boolean;
  nowMs?: number;
}

export interface LakeWriteResult {
  ok: boolean;
  reason: string;
  filePath: string;
  barCount: number;
}

const MIN_BARS_TO_WRITE = 34;

/** Writes one observed series. Synthetic or degenerate series are rejected. */
export function writeLakeSeries(input: LakeWriteInput): LakeWriteResult {
  const filePath = lakeFilePath(input.symbol, input.timeframe);
  if (input.isSynthetic !== false) {
    return { ok: false, reason: 'synthetische Serie — nicht in den Lake geschrieben', filePath, barCount: 0 };
  }
  if (!mlSymbolFileKey(input.symbol)) {
    return { ok: false, reason: 'Symbol fehlt', filePath, barCount: 0 };
  }
  const cleaned = dropUnfinishedBar(
    sanitizeObservedBars(input.bars),
    input.timeframe,
    input.nowMs ?? Date.now()
  );
  if (cleaned.length < MIN_BARS_TO_WRITE) {
    return {
      ok: false,
      reason: `nur ${cleaned.length} beobachtete Bars (< ${MIN_BARS_TO_WRITE})`,
      filePath,
      barCount: cleaned.length,
    };
  }
  const payload: LakeSeriesFile = {
    symbol: input.symbol.toUpperCase(),
    timeframe: input.timeframe,
    dataOrigin: 'OBSERVED',
    isSynthetic: false,
    source: input.source || 'unknown',
    collectedAt: Date.now(),
    bars: cleaned,
  };
  try {
    fs.mkdirSync(ML_LAKE_DIR, { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, filePath);
    return { ok: true, reason: 'ok', filePath, barCount: cleaned.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `Schreibfehler: ${message}`, filePath, barCount: 0 };
  }
}

export function readLakeSeries(symbol: string, timeframe: LakeTimeframe): LakeSeriesFile | null {
  const filePath = lakeFilePath(symbol, timeframe);
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<LakeSeriesFile>;
    if (parsed?.isSynthetic !== false || parsed?.dataOrigin !== 'OBSERVED') return null;
    const bars = sanitizeObservedBars((parsed.bars || []) as OHLCVCandle[]);
    if (bars.length < MIN_BARS_TO_WRITE) return null;
    return {
      symbol: String(parsed.symbol || symbol).toUpperCase(),
      timeframe,
      dataOrigin: 'OBSERVED',
      isSynthetic: false,
      source: typeof parsed.source === 'string' ? parsed.source : 'unknown',
      collectedAt: Number(parsed.collectedAt) || 0,
      bars,
    };
  } catch {
    return null;
  }
}

export interface LakeInventoryEntry {
  symbol: string;
  timeframe: LakeTimeframe;
  barCount: number;
  firstBar: number;
  lastBar: number;
  collectedAt: number;
}

export function readLakeInventory(symbols: readonly string[]): LakeInventoryEntry[] {
  const out: LakeInventoryEntry[] = [];
  for (const symbol of symbols) {
    for (const timeframe of LAKE_TIMEFRAMES) {
      const series = readLakeSeries(symbol, timeframe);
      if (!series) continue;
      out.push({
        symbol: series.symbol,
        timeframe,
        barCount: series.bars.length,
        firstBar: series.bars[0]?.time ?? 0,
        lastBar: series.bars[series.bars.length - 1]?.time ?? 0,
        collectedAt: series.collectedAt,
      });
    }
  }
  return out;
}

/** Artifact path helper shared by the status route and the trainers. */
export function mlArtifactPath(model: MlModelId): string {
  const file = model === 'candle_seq_net' ? 'candle_seq.pt' : `${model}.json`;
  return path.join(MLBASE_DIR, 'models', file);
}
