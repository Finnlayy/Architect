import { Worker } from 'worker_threads';
import {
  BacktestPerformanceMetrics,
  BacktestTrade,
  DataProviderId,
  EquityCurvePoint,
  OHLCVCandle,
  PineInputMeta,
  PinePlotLine,
  PinePlotShape,
  PineRunInfo,
  PineTable,
  PineTableCell,
  PipelineLogEvent,
  StrategyDefinition,
  TimeframeId,
} from '../types/terminal';
import { runMonteCarloDrawdown } from '../engine/quantStrategyEngine';
import {
  extractAvailablePlotNames,
  resolveIndicatorSignalMapping,
  simulateIndicatorSignalBacktest,
} from './features/backtest-pine/pineIndicatorEngine';

const PINE_TIMEOUT_MS = 60_000;

export const PINE_TIMEFRAMES: Record<TimeframeId, { pine: string; ms: number }> = {
  '1m': { pine: '1', ms: 60_000 },
  '5m': { pine: '5', ms: 300_000 },
  '15m': { pine: '15', ms: 900_000 },
  '1h': { pine: '60', ms: 3_600_000 },
  '4h': { pine: '240', ms: 14_400_000 },
  '1d': { pine: 'D', ms: 86_400_000 },
};

export interface RawPineTrade {
  entry_id: string;
  entry_comment?: string;
  entry_price: number;
  entry_bar_index: number;
  entry_time: number;
  exit_id?: string;
  exit_comment?: string;
  exit_price?: number;
  exit_bar_index?: number;
  exit_time?: number;
  size: number;
  profit?: number;
  commission?: number;
  max_drawdown?: number;
  max_runup?: number;
}

interface RawPlot {
  title: string;
  options: Record<string, any>;
  points: Array<{ time: number; value: number | boolean; color?: string }>;
}

interface RawTable extends Omit<PineTable, 'cells'> {
  cells: Array<Omit<PineTableCell, 'colspan' | 'rowspan'>>;
  merges: Array<{ startCol: number; startRow: number; endCol: number; endRow: number }>;
}

export interface RawPineResult {
  title: string;
  kind: 'strategy' | 'indicator';
  overlay: boolean;
  inputs: PineInputMeta[];
  warnings: string[];
  plots: RawPlot[];
  tables: RawTable[];
  strategy: null | {
    initialCapital: number;
    equity: number;
    processOrdersOnClose: boolean;
    closed: RawPineTrade[];
    open: RawPineTrade[];
  };
}

// Runs in its own thread so an endless loop in a script can be stopped and never blocks the server.
// Inlined because the production server is a single bundled file.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('worker_threads');
(async () => {
  const { PineTS, Indicator, Context } = require('pinets');
  // PineTS does not know formats with their own part for negative numbers, e.g. "+0.00;-0.00".
  const str = Object.getPrototypeOf(new Context({ marketData: [], source: [], tickerId: '', timeframe: '1', limit: 1 }).pine.str);
  const tostring = str.tostring;
  str.tostring = function (value, format) {
    if (typeof value !== 'number' || typeof format !== 'string' || !format.includes(';')) return tostring.call(this, value, format);
    const [positive, negative, zero] = format.split(';');
    if (value < 0) return tostring.call(this, -value, negative);
    return tostring.call(this, value, value === 0 && zero ? zero : positive);
  };
  const { inputs, bars, stub, symbol, timeframe, info } = workerData;
  // PineTS hands out strategy.closedtrades and strategy.opentrades as objects that float() rejects.
  const source = workerData.source.replace(
    /"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\\/\\/[^\\n]*|\\bstrategy\\.(?:closedtrades|opentrades)\\b(?!\\s*\\.)/g,
    (m) => (m.startsWith('strategy.') ? '(' + m + '+0)' : m)
  );
  const indicator = new Indicator(source, {});
  const meta = indicator.getInputsMeta();
  const kind = indicator.getDeclarationType();
  if (!kind) throw new Error('Im Skript fehlt eine strategy()- oder indicator()-Zeile.');
  const known = {};
  for (const m of meta) if (inputs && inputs[m.id] !== undefined) known[m.id] = inputs[m.id];
  // Other timeframes (request.security) are built from the chart's own closed bars, which keeps every
  // run reproducible. Without lookahead the engine reads an unfinished higher bar only on the stub.
  const DAY = 86400000;
  const periodOf = (tf) => {
    const m = /^(\\d*)([DWM]?)$/.exec(String(tf).toUpperCase());
    const n = m ? Number(m[1] || 1) : NaN;
    if (!m || !n || (m[2] === '' && m[1] === '')) throw new Error('Zeitrahmen ' + tf + ' wird nicht unterstützt.');
    if (m[2] === 'M') {
      return (t) => {
        const d = new Date(t);
        const i = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / n) * n;
        return [i, i + n].map((v) => Date.UTC(Math.floor(v / 12), v % 12));
      };
    }
    const ms = m[2] === 'W' ? n * 7 * DAY : m[2] === 'D' ? n * DAY : n * 60000;
    const offset = m[2] === 'W' ? 4 * DAY : 0; // weeks start on Monday
    return (t) => {
      const start = Math.floor((t - offset) / ms) * ms + offset;
      return [start, start + ms];
    };
  };
  const barMs = bars[0].closeTime + 1 - bars[0].openTime;
  const resample = (tf) => {
    const period = periodOf(tf);
    const [a, b] = period(bars[0].openTime);
    if (b - a < barMs) throw new Error('Das Skript braucht den kleineren Zeitrahmen ' + tf + '. Bitte den Chart auf diesen Zeitrahmen stellen.');
    const out = [];
    for (const bar of bars) {
      const [start, end] = period(bar.openTime);
      const cur = out[out.length - 1];
      if (cur && cur.openTime === start) {
        cur.high = Math.max(cur.high, bar.high);
        cur.low = Math.min(cur.low, bar.low);
        cur.close = bar.close;
        cur.volume += bar.volume;
      } else {
        out.push({ ...bar, openTime: start, closeTime: end - 1 });
      }
    }
    if (out.length && bars[0].openTime !== out[0].openTime) out.shift();
    return out;
  };
  // Prices of other symbols are loaded by the main thread, each symbol once.
  const asked = {};
  const askSymbol = (ticker) => (asked[ticker] ||= new Promise((resolve, reject) => {
    const onMessage = (m) => {
      if (m.ticker !== ticker) return;
      parentPort.off('message', onMessage);
      if (m.error) reject(new Error(m.error)); else resolve(m.bars);
    };
    parentPort.on('message', onMessage);
    parentPort.postMessage({ ask: ticker });
  }));
  const run = (data) => {
    const provider = {
      configure() {},
      async getSymbolInfo() { return info; },
      async getMarketData(ticker, tf) {
        const clean = String(ticker).split(':').pop();
        if (clean === symbol) return String(tf) === timeframe ? data : resample(tf);
        const [start, end] = periodOf(tf)(bars[0].openTime);
        if (end - start !== barMs) throw new Error('Das Skript fragt ' + ticker + ' auf einem anderen Zeitrahmen (' + tf + ') ab. Das wird noch nicht unterstützt.');
        const other = await askSymbol(String(ticker));
        // The forming bar has no final prices of the other symbol yet, so it keeps the last known ones.
        const last = other[other.length - 1];
        return data.length > bars.length && last ? [...other, { ...last, openTime: stub.openTime, closeTime: stub.closeTime }] : other;
      },
    };
    return new PineTS(provider, symbol, timeframe, data.length).run(new Indicator(source, known));
  };
  let ctx = await run(bars);
  // Orders from the last closed bar fill at the open of the bar that is forming now. A stub bar at
  // that open price shows the fill without letting the unfinished bar create signals of its own.
  if (stub && kind === 'strategy' && !ctx.strategy.config.process_orders_on_close) {
    ctx = await run([...bars, stub]);
  }
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  const pick = (t) => ({
    entry_id: String(t.entry_id ?? ''), entry_comment: t.entry_comment, entry_price: t.entry_price,
    entry_bar_index: t.entry_bar_index, entry_time: t.entry_time, exit_id: t.exit_id,
    exit_comment: t.exit_comment, exit_price: t.exit_price, exit_bar_index: t.exit_bar_index,
    exit_time: t.exit_time, size: t.size, profit: t.profit, commission: t.commission,
    max_drawdown: t.max_drawdown, max_runup: t.max_runup,
  });
  const lastClosed = bars[bars.length - 1].openTime;
  const plots = Object.values(ctx.plots || {}).filter((p) => p && Array.isArray(p.data)).map((p) => ({
    title: String(p.title || (p.data[0] && p.data[0].title) || ''),
    options: JSON.parse(JSON.stringify(p.options || {})),
    points: p.data
      .filter((d) => d && num(d.time) && d.time <= lastClosed && (num(d.value) || d.value === true))
      .map((d) => ({ time: d.time, value: d.value, color: d.options && d.options.color })),
  }));
  const drawn = ((ctx.plots || {}).__tables__ || {}).data || [];
  const tables = ((drawn[drawn.length - 1] || {}).value || []).filter((t) => t && !t._deleted).slice(0, 12).map((t) => ({
    position: String(t.position), columns: t.columns, rows: t.rows, bgcolor: t.bgcolor, borderColor: t.border_color,
    borderWidth: t.border_width, frameColor: t.frame_color, frameWidth: t.frame_width,
    cells: (t.cells || []).flatMap((row, y) => (row || []).flatMap((c, x) => (!c || c._merged ? [] : [{
      row: y, column: x, text: String(c.text ?? ''), color: c.text_color, bgcolor: c.bgcolor, align: c.text_halign,
      size: c.text_size, bold: String(c.text_formatting).includes('bold'), height: c.height,
    }]))),
    merges: t.merges || [],
  }));
  const s = ctx.strategy;
  const cfg = (s && s.config) || ctx.indicator || {};
  parentPort.postMessage({ ok: true, result: {
    title: String(cfg.title || ''), kind, overlay: cfg.overlay === true,
    inputs: meta.filter((m) => ['string', 'number', 'boolean'].includes(typeof m.defval)).map((m) => ({
      id: m.id, title: m.title || m.name || m.id, type: m.type, defval: m.defval,
      options: m.options, minval: m.minval, maxval: m.maxval, step: m.step,
    })),
    warnings: (ctx.warnings || []).map((w) => String((w && w.message) || w)).slice(0, 10),
    plots, tables,
    strategy: kind === 'strategy' ? {
      initialCapital: s.initial_capital, equity: s.equity,
      processOrdersOnClose: s.config.process_orders_on_close === true,
      closed: s.closedtrades.map(pick), open: s.opentrades.map(pick),
    } : null,
  } });
})().catch((e) => parentPort.postMessage({ ok: false, error: String((e && e.message) || e) }));
`;

/** syminfo.* for the script. The tick size is the largest step that all real prices are multiples of. */
function symbolInfo(ticker: string, name: string, candles: OHLCVCandle[]) {
  let decimals = 0;
  for (const c of candles) {
    for (const price of [c.open, c.high, c.low, c.close]) {
      const text = price < 1e-6 ? price.toFixed(12).replace(/0+$/, '') : String(price);
      decimals = Math.max(decimals, Math.min(12, (text.split('.')[1] || '').length));
    }
  }
  const [base, quote] = name.toUpperCase().replace(/\.P$/, '').split('/');
  const currency = quote || /(USDT|USDC|USD|EUR)$/.exec(base)?.[1] || 'USD';
  let steps = 0;
  for (const c of candles) {
    for (const price of [c.open, c.high, c.low, c.close]) {
      let rest = Math.round(price * 10 ** decimals);
      while (rest) [steps, rest] = [rest, steps % rest];
    }
  }
  const mintick = Number(((steps || 1) * 10 ** -decimals).toFixed(decimals));
  return {
    ticker,
    tickerid: ticker,
    main_tickerid: ticker,
    root: ticker,
    prefix: '',
    description: name,
    type: 'crypto',
    basecurrency: quote ? base : base.slice(0, -currency.length),
    currency,
    timezone: 'Etc/UTC',
    session: '24x7',
    volumetype: 'base',
    mintick,
    minmove: steps || 1,
    pricescale: 10 ** decimals,
    pointvalue: 1,
    mincontract: 0.000001,
  };
}

/** Prices of another symbol, one bar for every given chart bar. */
export type LoadSymbol = (ticker: string, chart: OHLCVCandle[]) => Promise<OHLCVCandle[]>;

export async function executePine(
  source: string,
  candles: OHLCVCandle[],
  opts: { symbol: string; timeframe: TimeframeId; inputs?: StrategyDefinition['pineInputs']; now?: number; timeoutMs?: number; loadSymbol?: LoadSymbol }
): Promise<{ raw: RawPineResult; closedCandles: OHLCVCandle[] }> {
  const tf = PINE_TIMEFRAMES[opts.timeframe];
  if (!tf) throw new Error(`Zeitrahmen ${opts.timeframe} wird für Pine-Skripte nicht unterstützt.`);
  const now = opts.now ?? Date.now();
  const timeoutMs = opts.timeoutMs ?? PINE_TIMEOUT_MS;
  const closedCandles = candles.filter((c) => c.time + tf.ms <= now);
  const forming = candles.length > closedCandles.length ? candles[candles.length - 1] : null;
  if (closedCandles.length < 10) throw new Error('Zu wenige abgeschlossene Kerzen für das Pine-Skript.');

  const toBar = (c: OHLCVCandle) => ({
    openTime: c.time,
    closeTime: c.time + tf.ms - 1,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
  });
  const stub = forming
    ? { ...toBar(forming), high: forming.open, low: forming.open, close: forming.open, volume: 0 }
    : null;

  const symbol = opts.symbol.replace(/[^A-Za-z0-9.]/g, '');
  const raw = await new Promise<RawPineResult>((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      env: {}, // scripts never see API keys
      workerData: {
        source,
        inputs: opts.inputs || {},
        bars: closedCandles.map(toBar),
        stub,
        symbol,
        timeframe: tf.pine,
        info: symbolInfo(symbol, opts.symbol, closedCandles),
      },
    });
    const timer = setTimeout(() => {
      reject(new Error(`Pine-Skript nach ${timeoutMs / 1000} Sekunden abgebrochen.`));
      void worker.terminate();
    }, timeoutMs);
    worker.on('message', (msg: any) => {
      if (msg.ask) {
        const answer = opts.loadSymbol
          ? opts.loadSymbol(msg.ask, closedCandles)
          : Promise.reject(new Error(`Das Skript fragt Kurse von ${msg.ask} ab. Andere Symbole werden hier nicht unterstützt.`));
        answer.then(
          (bars) => worker.postMessage({ ticker: msg.ask, bars: bars.map(toBar) }),
          (err) => {
            // Rejected here, so the caller can tell missing prices from a broken script
            clearTimeout(timer);
            reject(err);
            void worker.terminate();
          }
        );
        return;
      }
      clearTimeout(timer);
      if (msg.ok) resolve(msg.result);
      else reject(new Error(`Pine-Fehler: ${msg.error}`));
      void worker.terminate();
    });
    worker.once('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Pine-Fehler: ${err.message}`));
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Pine-Fehler: Das Skript wurde unerwartet beendet.'));
    });
  });
  return { raw, closedCandles };
}

/** color.na and unknown values are not valid chart colors. */
const chartColor = (v: unknown): string | null =>
  typeof v === 'string' && /^(#[0-9a-f]{6}([0-9a-f]{2})?|rgba?\([\d\s.,%]+\))$/i.test(v) ? v : null;

function buildPlots(raw: RawPineResult): { lines: PinePlotLine[]; shapes: PinePlotShape[] } {
  const lines: PinePlotLine[] = [];
  const shapes: PinePlotShape[] = [];
  for (const plot of raw.plots) {
    const o = plot.options;
    const style = String(o.style || '');
    if (o.display === 'none' || o.display === 'data_window' || o.display === 'status_line') continue;
    if (!plot.points.length) continue;
    if (style === 'shape' || style === 'char') {
      const location = String(o.location || '').toLowerCase();
      if (!location.includes('bar')) continue;
      const above = location.includes('above');
      const kind = String(o.shape || '');
      for (const p of plot.points) {
        if (!p.value) continue;
        shapes.push({
          time: p.time,
          position: above ? 'aboveBar' : 'belowBar',
          shape: /up/.test(kind) ? 'arrowUp' : /down/.test(kind) ? 'arrowDown' : /square|label/.test(kind) ? 'square' : 'circle',
          color: chartColor(p.color) || chartColor(o.color) || '#8B95A5',
          text: String(o.text || o.char || '').slice(0, 12),
        });
      }
    } else if (/^(style_)?(line|linebr|line_br|stepline.*|)$/.test(style)) {
      if (!raw.overlay && !o.force_overlay) continue;
      lines.push({
        title: plot.title,
        color: chartColor(o.color) || '#2962FF',
        breaks: /br$/.test(style),
        points: plot.points.map((p) => ({
          time: p.time,
          value: Number(p.value),
          ...(p.color ? { color: chartColor(p.color) || 'rgba(0,0,0,0)' } : {}),
        })),
      });
    }
  }
  return { lines: lines.slice(0, 40), shapes: shapes.slice(-500) };
}

function buildTables(raw: RawPineResult): PineTable[] {
  return raw.tables.map(({ merges, cells, ...table }) => ({
    ...table,
    bgcolor: chartColor(table.bgcolor),
    borderColor: chartColor(table.borderColor),
    frameColor: chartColor(table.frameColor),
    cells: cells.map((c) => {
      const m = merges.find((x) => x.startCol === c.column && x.startRow === c.row);
      return {
        ...c,
        color: chartColor(c.color),
        bgcolor: chartColor(c.bgcolor),
        colspan: m ? m.endCol - m.startCol + 1 : 1,
        rowspan: m ? m.endRow - m.startRow + 1 : 1,
      };
    }),
  }));
}

const round = (v: number, digits = 4) => Number((Number.isFinite(v) ? v : 0).toFixed(digits));

/** Runs the strategy's own Pine script and maps the result onto the app's backtest format. */
export async function runPineBacktest(
  strategy: StrategyDefinition,
  candles: OHLCVCandle[],
  provider: DataProviderId,
  symbol: string,
  loadSymbol?: LoadSymbol,
  now?: number
): Promise<{
  trades: BacktestTrade[];
  pipelineEvents: PipelineLogEvent[];
  equityCurve: EquityCurvePoint[];
  metrics: BacktestPerformanceMetrics;
  pine: PineRunInfo;
}> {
  const { raw } = await executePine(strategy.pineSource || '', candles, {
    symbol,
    timeframe: strategy.timeframe,
    inputs: strategy.pineInputs,
    loadSymbol,
    now,
  });

  const availablePlots = extractAvailablePlotNames(raw.plots);
  if (raw.kind === 'indicator' && strategy.pineExecutionMode !== 'PINETS_BROKER') {
    const resolvedMapping = resolveIndicatorSignalMapping(availablePlots, strategy.pineSignalMapping);
    if (resolvedMapping) {
      const sim = simulateIndicatorSignalBacktest(
        strategy,
        candles,
        raw.plots,
        resolvedMapping,
        provider,
        symbol
      );
      return {
        ...sim,
        pine: {
          title: raw.title || strategy.name,
          kind: raw.kind,
          overlay: raw.overlay,
          ...buildPlots(raw),
          inputs: raw.inputs,
          warnings: raw.warnings,
          tables: buildTables(raw),
          openTrades: 0,
          executionMode: 'INDICATOR_SIGNAL_ENGINE',
          availablePlots,
          resolvedSignalMapping: resolvedMapping,
        },
      };
    }
  }

  const initialCapital = raw.strategy?.initialCapital ?? strategy.initialCapital;
  const lastBar = candles[candles.length - 1];
  const rows = [
    ...(raw.strategy?.closed || []).map((t) => ({ t, open: false })),
    ...(raw.strategy?.open || []).map((t) => ({ t, open: true })),
  ].sort((a, b) => a.t.entry_time - b.t.entry_time || (a.t.exit_time ?? Infinity) - (b.t.exit_time ?? Infinity));

  const trades: BacktestTrade[] = rows.map(({ t, open }, i) => {
    const long = t.size >= 0;
    const quantity = Math.abs(t.size);
    const exitPrice = open ? lastBar.close : t.exit_price!;
    const fee = t.commission || 0;
    const gross = (exitPrice - t.entry_price) * t.size;
    const net = open ? gross - fee : t.profit!;
    const notional = quantity * t.entry_price;
    const pct = (v: number | undefined) => (notional > 0 ? round((Math.abs(v || 0) / notional) * 100, 2) : 0);
    const label = open ? 'Position noch offen' : t.exit_comment || t.exit_id || 'Ausstieg laut Skript';
    return {
      id: `PINE-${i + 1}-${t.entry_time}`,
      tradeNumber: i + 1,
      symbol,
      provider,
      side: long ? 'LONG' : 'SHORT',
      entryTime: t.entry_time,
      exitTime: open ? lastBar.time : t.exit_time!,
      entryPrice: t.entry_price,
      exitPrice,
      // Pine does not report the bracket levels of a trade. 0 means unknown.
      stopLossPrice: 0,
      takeProfitPrice: 0,
      quantity,
      notionalUsd: round(notional),
      sizePctEquity: round((notional / Math.max(1e-9, initialCapital)) * 100, 2),
      grossPnlUsd: round(gross),
      feeUsd: round(fee),
      slippageUsd: 0,
      netPnlUsd: round(net),
      returnPct: notional > 0 ? round((net / notional) * 100, 2) : 0,
      rMultiple: 0,
      mfePct: pct(t.max_runup),
      maePct: pct(t.max_drawdown),
      exitReason: open ? 'END_OF_DATA' : 'SIGNAL',
      reasonDetail: `${t.entry_comment || t.entry_id} → ${label}`,
      cosPhiAtEntry: 0,
      concurrentSlot: 1,
    };
  });

  let peak = initialCapital;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  let peakConcurrent = 0;
  const equityCurve: EquityCurvePoint[] = candles.map((c) => {
    let equity = initialCapital;
    let balance = initialCapital;
    let openCount = 0;
    for (const { t, open } of rows) {
      if (t.entry_time > c.time) continue;
      if (!open && t.exit_time! <= c.time) {
        equity += t.profit!;
        balance += t.profit!;
      } else {
        const entryFee = open ? t.commission || 0 : (t.commission || 0) / 2;
        openCount++;
        equity += (c.close - t.entry_price) * t.size - entryFee;
        balance -= entryFee;
      }
    }
    peak = Math.max(peak, equity);
    const dd = peak - equity;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    maxDdUsd = Math.max(maxDdUsd, dd);
    maxDdPct = Math.max(maxDdPct, ddPct);
    peakConcurrent = Math.max(peakConcurrent, openCount);
    return {
      time: c.time,
      equity: round(equity),
      balance: round(balance),
      drawdownPct: round(ddPct, 2),
      drawdownUsd: round(dd),
      shadowEquity: initialCapital,
      openTradesCount: openCount,
      price: c.close,
    };
  });

  const closed = trades.filter((t) => t.exitReason !== 'END_OF_DATA');
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const wins = closed.filter((t) => t.netPnlUsd > 0);
  const losses = closed.filter((t) => t.netPnlUsd <= 0);
  const grossProfit = sum(wins.map((t) => t.netPnlUsd));
  const grossLoss = Math.abs(sum(losses.map((t) => t.netPnlUsd)));
  const finalEquity = equityCurve[equityCurve.length - 1]?.equity ?? initialCapital;
  const net = finalEquity - initialCapital;
  const notional = sum(closed.map((t) => t.notionalUsd));
  const returns = closed.map((t) => t.returnPct);
  const mean = returns.length ? sum(returns) / returns.length : 0;
  const std = returns.length > 1 ? Math.sqrt(sum(returns.map((r) => (r - mean) ** 2)) / (returns.length - 1)) : 0;
  const downside = returns.length > 1 ? Math.sqrt(sum(returns.filter((r) => r < 0).map((r) => r * r)) / returns.length) : 0;
  const scale = Math.sqrt(Math.min(252, returns.length));
  const mc = runMonteCarloDrawdown(closed.map((t) => t.netPnlUsd), initialCapital, 10000);

  const metrics: BacktestPerformanceMetrics = {
    initialCapital,
    finalEquity: round(finalEquity),
    netProfitUsd: round(net),
    netReturnPct: round((net / Math.max(1e-9, initialCapital)) * 100, 2),
    grossProfitUsd: round(grossProfit),
    grossLossUsd: round(grossLoss),
    totalFeesUsd: round(sum(trades.map((t) => t.feeUsd))),
    profitFactor: round(grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0, 2),
    totalTrades: closed.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRatePct: closed.length ? round((wins.length / closed.length) * 100, 1) : 0,
    avgWinUsd: wins.length ? round(grossProfit / wins.length) : 0,
    avgLossUsd: losses.length ? round(-grossLoss / losses.length) : 0,
    expectancyUsd: closed.length ? round((grossProfit - grossLoss) / closed.length) : 0,
    sharpeRatio: std > 1e-6 ? round((mean / std) * scale, 2) : 0,
    sortinoRatio: downside > 1e-6 ? round((mean / downside) * scale, 2) : 0,
    tradeQualityMuSigma: std > 1e-6 ? round(mean / std, 2) : 0,
    maxDrawdownPct: round(maxDdPct, 2),
    maxDrawdownUsd: round(maxDdUsd),
    recoveryFactor: maxDdUsd > 0 ? round(net / maxDdUsd, 2) : 0,
    avgMfePct: closed.length ? round(sum(closed.map((t) => t.mfePct)) / closed.length, 2) : 0,
    avgMaePct: closed.length ? round(sum(closed.map((t) => t.maePct)) / closed.length, 2) : 0,
    peakConcurrentTrades: peakConcurrent,
    maxConcurrentLimit: strategy.maxConcurrentTrades,
    filteredSignalsCount: 0,
    filteredByMax20Cap: 0,
    filteredByCosPhiChop: 0,
    profitEfficiencyRatio: notional > 0 ? round((net / notional) * 100, 3) : 0,
    totalNotionalTradedUsd: round(notional, 2),
    monteCarloP50DrawdownPct: mc.p50Pct,
    monteCarloP95DrawdownPct: mc.p95Pct,
    monteCarloP99DrawdownPct: mc.p99Pct,
    monteCarloP95DrawdownUsd: mc.p95Usd,
    monteCarloRuns: mc.runsExecuted,
    monteCarloHistogram: mc.histogram,
    slFirstStrictUsed: false,
    exitDistribution: {
      TP: 0,
      SL: 0,
      TRAIL: 0,
      EARLY_OPP: 0,
      END_OF_DATA: trades.length - closed.length,
      SIGNAL: closed.length,
    },
  };

  const pipelineEvents: PipelineLogEvent[] = trades
    .flatMap((t): PipelineLogEvent[] => {
      const base = { symbol, side: t.side, sizePctEquity: t.sizePctEquity, stage: 'EXECUTOR' as const, activeSlots: 1 };
      const enter: PipelineLogEvent = {
        ...base, id: `EVT-IN-${t.id}`, timestamp: t.entryTime, action: 'ENTER', price: t.entryPrice, reason: t.reasonDetail,
      };
      if (t.exitReason === 'END_OF_DATA') return [enter];
      return [enter, {
        ...base, id: `EVT-OUT-${t.id}`, timestamp: t.exitTime, action: 'EXIT', price: t.exitPrice,
        pnlUsd: t.netPnlUsd, returnPct: t.returnPct, reason: t.reasonDetail,
      }];
    })
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 120);

  const warnings =
    raw.kind === 'indicator' && availablePlots.length > 0 && strategy.pineExecutionMode !== 'PINETS_BROKER'
      ? [
          ...raw.warnings,
          'Indikator ohne erkannte Signal-Plots (0 Trades). Wähle im Signal-Mapping Long-/Short-Plots aus.',
        ]
      : raw.warnings;

  return {
    trades: trades.reverse(),
    pipelineEvents,
    equityCurve,
    metrics,
    pine: {
      title: raw.title || strategy.name,
      kind: raw.kind,
      overlay: raw.overlay,
      ...buildPlots(raw),
      inputs: raw.inputs,
      warnings,
      tables: buildTables(raw),
      openTrades: raw.strategy?.open.length ?? 0,
      executionMode: 'PINETS_BROKER',
      availablePlots,
    },
  };
}
