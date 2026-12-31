import type { OHLCVCandle, StrategyDefinition, TimeframeId as Timeframe } from '../../types/terminal';

export type ChartRuleDirection = 'Long' | 'Short';
export type ChartRuleTriggerKind = 'fixed' | 'break' | 'ema';
export type ChartRuleFilterKind = 'trend' | 'vol';
export type ChartRuleDistanceUnit = 'percent' | 'points';

export interface ChartDrawingSourceMeta {
  drawingId?: string;
  symbol: string;
  timeframe: Timeframe;
  barSeconds: number;
  anchorTimeSec?: number;
  dataOrigin: string;
  priceBasis: 'last_trade' | 'mark';
}

export interface DrawnPositionStrategySeed {
  drawingId?: string;
  direction: ChartRuleDirection;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  anchorTimeSec?: number;
  symbol?: string;
  timeframe?: Timeframe;
}

export interface ChartRuleDraft {
  name?: string;
  parentId?: string | null;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  timeframe: Timeframe;
  barSeconds: number;
  direction: ChartRuleDirection;
  triggerKind: ChartRuleTriggerKind;
  filters: ChartRuleFilterKind[];
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  quantity: number;
  minQty?: number;
  qtyStep?: number;
  tickSize?: number;
  leverage: number;
  initialCapitalUSDT: number;
  feePercentPerSide: number;
  distanceUnit: ChartRuleDistanceUnit;
  drawingMeta?: ChartDrawingSourceMeta;
}

export interface ChartRuleEconomics {
  notionalUsd: number;
  marginUsd: number;
  entryFeeUsd: number;
  stopExitFeeUsd: number;
  targetExitFeeUsd: number;
  grossStopLossUsd: number;
  grossTargetProfitUsd: number;
  stopLossEstUsd: number;
  targetProfitEstUsd: number;
  stopDistancePrice: number;
  targetDistancePrice: number;
  stopDistancePct: number;
  targetDistancePct: number;
  netRiskReward: number | null;
  targetCoversFees: boolean;
}

export interface ChartRuleValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface ChartRuleSpecV1 {
  schema: 'chart-rule/1';
  versionHash: string;
  parentId: string | null;
  createdAt: string;
  mode: 'research_only';
  market: {
    intendedVenue: 'Pionex';
    type: 'linear_perpetual';
    symbol: string;
    base: string;
    quote: string;
    timeframe: Timeframe;
    barSeconds: number;
    basis: 'last_trade';
    data: string;
  };
  example: {
    price: number;
    stop: number;
    target: number;
  };
  direction: ChartRuleDirection;
  trigger: {
    on: 'confirmed_close';
    operation: 'cross_above' | 'cross_below';
    left: 'close';
    right:
      | { kind: 'price'; value: number; earliestBarOpenMs: number }
      | { kind: 'highest_high' | 'lowest_low'; length: 20; offset: 1 }
      | { kind: 'ema_close'; length: 20; offset: 0 };
  };
  allOf: Array<
    | { left: 'close'; test: '>' | '<'; right: { kind: 'ema_close'; length: 50; offset: 0 } }
    | { left: 'volume'; test: '>'; right: { kind: 'sma_volume'; length: 20; offset: 1 } }
  >;
  order: {
    flatOnly: true;
    quantityBase: number;
    quantityBTC?: number;
    fill: 'market_next_available_tick';
    pyramiding: 0;
    minimumPriorBars: 50;
  };
  exits: {
    reference: 'simulated_entry_fill';
    unit: 'signal_close_fraction' | 'USDT_per_BTC';
    stopDistance: number;
    targetDistance: number;
    rounding: 'nearest_tick_minimum_1';
    side: 'close_only';
  };
  model: {
    leverage: number;
    initialCapitalUSDT: number;
    feePercentPerSide: number;
    slippageTicks: 0;
    fundingIncluded: false;
    pionexLiquidationModel: false;
  };
  drawingSource?: ChartDrawingSourceMeta;
  allowLive: false;
}

export interface ChartRuleReferenceSignal {
  barIndex: number;
  timeMs: number;
  signalClose: number;
  fillPrice: number;
  stopPrice: number;
  targetPrice: number;
  exitBarIndex: number | null;
  exitReason: 'TP' | 'SL' | 'AMBIGUOUS_INTRABAR' | 'OPEN';
  ambiguousIntrabar: boolean;
}

export interface ChartRuleReferenceResult {
  signals: ChartRuleReferenceSignal[];
  ambiguousIntrabarCount: number;
  totalTrades: number;
}

const DEC_SCALE = 100_000_000n; // 10^8 fixed-point scaling for exact decimal arithmetic

function toScaled(val: number): bigint {
  if (!Number.isFinite(val)) return 0n;
  const fixed = val.toFixed(8);
  const neg = fixed.startsWith('-');
  const clean = neg ? fixed.slice(1) : fixed;
  const [intPart, fracPart = ''] = clean.split('.');
  const padded = (fracPart + '00000000').slice(0, 8);
  const raw = BigInt(intPart) * DEC_SCALE + BigInt(padded);
  return neg ? -raw : raw;
}

function fromScaled(scaled: bigint): number {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const intPart = abs / DEC_SCALE;
  const fracPart = abs % DEC_SCALE;
  const str = `${neg ? '-' : ''}${intPart.toString()}.${fracPart.toString().padStart(8, '0')}`;
  return Number(str);
}

function mulScaled(a: bigint, b: bigint): bigint {
  return (a * b) / DEC_SCALE;
}

function divScaled(a: bigint, b: bigint): bigint {
  if (b === 0n) return 0n;
  return (a * DEC_SCALE) / b;
}

export function timeframeToSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
    default:
      return 60;
  }
}

export function parseSymbolPair(symbol: string): { base: string; quote: string } {
  const clean = symbol.trim().toUpperCase().replace(/\.P$/, '');
  if (clean.includes('/')) {
    const [b, q] = clean.split('/');
    return { base: b || 'BTC', quote: q || 'USDT' };
  }
  if (clean.includes('_')) {
    const [b, q] = clean.split('_');
    return { base: b || 'BTC', quote: q || 'USDT' };
  }
  if (clean.endsWith('USDT') && clean.length > 4) {
    return { base: clean.slice(0, -4), quote: 'USDT' };
  }
  if (clean.endsWith('USD') && clean.length > 3) {
    return { base: clean.slice(0, -3), quote: 'USD' };
  }
  return { base: clean || 'BTC', quote: 'USDT' };
}

export function inferTickSize(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0.01;
  if (price >= 1000) return 1;
  if (price >= 100) return 0.1;
  if (price >= 1) return 0.01;
  if (price >= 0.01) return 0.0001;
  return 0.000001;
}

export function roundToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || !Number.isFinite(tickSize) || tickSize <= 0) return price;
  const decimals = Math.max(0, Math.min(8, Math.ceil(-Math.log10(tickSize))));
  return Number((Math.round(price / tickSize) * tickSize).toFixed(decimals));
}

/**
 * Exact fixed-point Futures/Spot economics calculation.
 * Leverage changes ONLY the simplified initial margin; at fixed quantity it NEVER changes
 * the estimated stop loss or target profit in USDT.
 */
export function computeChartRuleEconomics(draft: {
  direction: ChartRuleDirection;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  quantity: number;
  leverage: number;
  feePercentPerSide: number;
}): ChartRuleEconomics {
  const dirSign = draft.direction === 'Long' ? 1n : -1n;
  const p = toScaled(draft.entryPrice);
  const s = toScaled(draft.stopPrice);
  const t = toScaled(draft.targetPrice);
  const q = toScaled(draft.quantity);
  const lev = toScaled(Math.max(1, draft.leverage));
  const feeRate = divScaled(toScaled(Math.max(0, draft.feePercentPerSide)), toScaled(100));

  const notionalS = mulScaled(p, q);
  const marginS = divScaled(notionalS, lev);

  const dsS = dirSign * (p - s);
  const dtS = dirSign * (t - p);

  const grossLossS = mulScaled(q, dsS);
  const grossProfitS = mulScaled(q, dtS);

  const entryFeeS = mulScaled(notionalS, feeRate);
  const stopExitFeeS = mulScaled(mulScaled(q, s), feeRate);
  const targetExitFeeS = mulScaled(mulScaled(q, t), feeRate);

  const stopLossEstS = grossLossS + entryFeeS + stopExitFeeS;
  const targetProfitEstS = grossProfitS - entryFeeS - targetExitFeeS;

  const stopDistPct = draft.entryPrice > 0 ? (fromScaled(dsS) / draft.entryPrice) * 100 : 0;
  const targetDistPct = draft.entryPrice > 0 ? (fromScaled(dtS) / draft.entryPrice) * 100 : 0;

  const stopLossEstUsd = fromScaled(stopLossEstS);
  const targetProfitEstUsd = fromScaled(targetProfitEstS);
  const netRiskReward =
    stopLossEstUsd > 0 && targetProfitEstUsd > 0 ? targetProfitEstUsd / stopLossEstUsd : null;

  return {
    notionalUsd: fromScaled(notionalS),
    marginUsd: fromScaled(marginS),
    entryFeeUsd: fromScaled(entryFeeS),
    stopExitFeeUsd: fromScaled(stopExitFeeS),
    targetExitFeeUsd: fromScaled(targetExitFeeS),
    grossStopLossUsd: fromScaled(grossLossS),
    grossTargetProfitUsd: fromScaled(grossProfitS),
    stopLossEstUsd,
    targetProfitEstUsd,
    stopDistancePrice: fromScaled(dsS),
    targetDistancePrice: fromScaled(dtS),
    stopDistancePct: stopDistPct,
    targetDistancePct: targetDistPct,
    netRiskReward,
    targetCoversFees: targetProfitEstUsd > 0,
  };
}

export function validateChartRuleDraft(draft: ChartRuleDraft): ChartRuleValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const minQty = draft.minQty ?? 0.001;
  const qtyStep = draft.qtyStep ?? 0.001;

  if (!Number.isFinite(draft.entryPrice) || draft.entryPrice <= 0) {
    errors.push('Referenzpreis muss größer als 0 sein.');
  }
  if (!Number.isFinite(draft.stopPrice) || draft.stopPrice <= 0) {
    errors.push('Stopp-Preis muss größer als 0 sein.');
  }
  if (!Number.isFinite(draft.targetPrice) || draft.targetPrice <= 0) {
    errors.push('Ziel-Preis muss größer als 0 sein.');
  }
  if (!Number.isFinite(draft.quantity) || draft.quantity < minQty - 1e-12) {
    errors.push(`Menge liegt unter dem Minimum (${minQty} ${draft.baseAsset}). Keine automatische Aufrundung.`);
  } else if (qtyStep > 0) {
    const steps = draft.quantity / qtyStep;
    if (Math.abs(steps - Math.round(steps)) > 1e-4) {
      errors.push(`Menge muss ein Vielfaches von ${qtyStep} ${draft.baseAsset} sein.`);
    }
  }
  if (!Number.isFinite(draft.leverage) || draft.leverage < 1 || draft.leverage > 20 || !Number.isInteger(draft.leverage)) {
    errors.push('Simulations-Hebel muss eine ganze Zahl zwischen 1× und 20× sein.');
  }
  if (!Number.isFinite(draft.feePercentPerSide) || draft.feePercentPerSide < 0 || draft.feePercentPerSide > 2) {
    errors.push('Gebühr pro Seite muss zwischen 0 % und 2 % liegen.');
  }

  if (errors.length === 0) {
    if (draft.direction === 'Long' && !(draft.stopPrice < draft.entryPrice && draft.entryPrice < draft.targetPrice)) {
      errors.push('Long erfordert Stopp < Referenz < Ziel.');
    }
    if (draft.direction === 'Short' && !(draft.targetPrice < draft.entryPrice && draft.entryPrice < draft.stopPrice)) {
      errors.push('Short erfordert Ziel < Referenz < Stopp.');
    }
  }

  if (errors.length === 0) {
    const econ = computeChartRuleEconomics(draft);
    if (!econ.targetCoversFees) {
      warnings.push('Das Ziel deckt die angenommenen Ein- und Ausstiegsgebühren nicht.');
    }
    if (draft.triggerKind === 'fixed') {
      warnings.push('Feste Preislinie wirkt erst ab Erstellungszeitpunkt — keine rückwirkenden Backtest-Signale.');
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

function deterministicHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function buildChartRuleSpec(draft: ChartRuleDraft, nowMs: number = Date.now()): ChartRuleSpecV1 {
  const long = draft.direction === 'Long';
  const dir = long ? 1 : -1;
  const ds = dir * (draft.entryPrice - draft.stopPrice);
  const dt = dir * (draft.targetPrice - draft.entryPrice);
  const pct = draft.distanceUnit === 'percent';
  const uniqueFilters = Array.from(new Set(draft.filters)).sort();

  const canonicalForHash = JSON.stringify({
    symbol: draft.symbol,
    timeframe: draft.timeframe,
    direction: draft.direction,
    triggerKind: draft.triggerKind,
    filters: uniqueFilters,
    entry: draft.entryPrice,
    stop: draft.stopPrice,
    target: draft.targetPrice,
    quantity: draft.quantity,
    leverage: draft.leverage,
    fee: draft.feePercentPerSide,
    distanceUnit: draft.distanceUnit,
  });

  const versionHash = deterministicHashHex(canonicalForHash);

  const spec: ChartRuleSpecV1 = {
    schema: 'chart-rule/1',
    versionHash,
    parentId: draft.parentId ?? null,
    createdAt: new Date(nowMs).toISOString(),
    mode: 'research_only',
    market: {
      intendedVenue: 'Pionex',
      type: 'linear_perpetual',
      symbol: draft.symbol,
      base: draft.baseAsset,
      quote: draft.quoteAsset,
      timeframe: draft.timeframe,
      barSeconds: draft.barSeconds,
      basis: 'last_trade',
      data: draft.drawingMeta?.dataOrigin || 'host_chart_verify_before_use',
    },
    example: {
      price: draft.entryPrice,
      stop: draft.stopPrice,
      target: draft.targetPrice,
    },
    direction: draft.direction,
    trigger: {
      on: 'confirmed_close',
      operation: long ? 'cross_above' : 'cross_below',
      left: 'close',
      right:
        draft.triggerKind === 'fixed'
          ? { kind: 'price', value: draft.entryPrice, earliestBarOpenMs: nowMs }
          : draft.triggerKind === 'break'
          ? { kind: long ? 'highest_high' : 'lowest_low', length: 20, offset: 1 }
          : { kind: 'ema_close', length: 20, offset: 0 },
    },
    allOf: [
      ...(uniqueFilters.includes('trend')
        ? [{ left: 'close' as const, test: (long ? '>' : '<') as '>' | '<', right: { kind: 'ema_close' as const, length: 50 as const, offset: 0 as const } }]
        : []),
      ...(uniqueFilters.includes('vol')
        ? [{ left: 'volume' as const, test: '>' as const, right: { kind: 'sma_volume' as const, length: 20 as const, offset: 1 as const } }]
        : []),
    ],
    order: {
      flatOnly: true,
      quantityBase: draft.quantity,
      ...(draft.baseAsset === 'BTC' ? { quantityBTC: draft.quantity } : {}),
      fill: 'market_next_available_tick',
      pyramiding: 0,
      minimumPriorBars: 50,
    },
    exits: {
      reference: 'simulated_entry_fill',
      unit: pct ? 'signal_close_fraction' : 'USDT_per_BTC',
      stopDistance: pct ? ds / draft.entryPrice : ds,
      targetDistance: pct ? dt / draft.entryPrice : dt,
      rounding: 'nearest_tick_minimum_1',
      side: 'close_only',
    },
    model: {
      leverage: draft.leverage,
      initialCapitalUSDT: draft.initialCapitalUSDT,
      feePercentPerSide: draft.feePercentPerSide,
      slippageTicks: 0,
      fundingIncluded: false,
      pionexLiquidationModel: false,
    },
    ...(draft.drawingMeta ? { drawingSource: draft.drawingMeta } : {}),
    allowLive: false,
  };

  return spec;
}

export function parseChartRuleJson(raw: string): { ok: true; spec: ChartRuleSpecV1 } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.schema !== 'chart-rule/1') {
      return { ok: false, error: 'Ungültiges Regel-Schema (erwartet chart-rule/1).' };
    }
    if (parsed.allowLive !== false) {
      return { ok: false, error: 'Sicherheitsblockade: allowLive muss false sein.' };
    }
    if (parsed.direction !== 'Long' && parsed.direction !== 'Short') {
      return { ok: false, error: 'Ungültige Richtung (erwartet Long oder Short).' };
    }
    if (!parsed.trigger || !parsed.exits || !parsed.model || !parsed.example) {
      return { ok: false, error: 'Pflichtfelder fehlen im Regel-JSON.' };
    }
    return { ok: true, spec: parsed as ChartRuleSpecV1 };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'JSON konnte nicht geparst werden.' };
  }
}

export function buildPlainGermanRuleText(spec: ChartRuleSpecV1): string {
  const long = spec.direction === 'Long';
  const cross = long ? 'von unten nach oben' : 'von oben nach unten';
  const cmp = long ? 'über' : 'unter';
  const tfLabel = spec.market.timeframe;
  const fmtDe = (n: number, dec = 2) =>
    n.toLocaleString('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });

  let triggerRef = 'den EMA 20';
  if (spec.trigger.right.kind === 'price') {
    triggerRef = `${fmtDe(spec.trigger.right.value, spec.trigger.right.value >= 100 ? 0 : 4)} ${spec.market.quote}`;
  } else if (spec.trigger.right.kind === 'highest_high' || spec.trigger.right.kind === 'lowest_low') {
    triggerRef = `${long ? 'das höchste Hoch' : 'das tiefste Tief'} der vorherigen 20 Kerzen`;
  }

  const conds: string[] = [];
  for (const f of spec.allOf) {
    if (f.left === 'close') conds.push(`Schlusskurs ${cmp} EMA 50`);
    if (f.left === 'volume') conds.push('Volumen über dem Mittel der vorherigen 20 Kerzen');
  }

  const isPct = spec.exits.unit === 'signal_close_fraction';
  const stopLabel = isPct
    ? `${fmtDe(spec.exits.stopDistance * 100, 4)} %`
    : `${fmtDe(spec.exits.stopDistance, spec.exits.stopDistance >= 10 ? 0 : 4)} ${spec.market.quote}`;
  const targetLabel = isPct
    ? `${fmtDe(spec.exits.targetDistance * 100, 4)} %`
    : `${fmtDe(spec.exits.targetDistance, spec.exits.targetDistance >= 10 ? 0 : 4)} ${spec.market.quote}`;

  const qtyText = `${fmtDe(spec.order.quantityBase, 3)} ${spec.market.base}`;
  const fixedNote =
    spec.trigger.right.kind === 'price'
      ? ' Die feste Preislinie wird erst ab dem Erstellungszeitpunkt aktiv (keine rückwirkenden Signale).'
      : '';

  return (
    `Der ${tfLabel}-Schlusskurs kreuzt ${triggerRef} ${cross}.` +
    (conds.length ? ` Zusätzlich gilt auf derselben bestätigten Kerze: ${conds.join(' und ')}.` : '') +
    ` Wenn keine Position offen ist (nach mindestens 50 Vorlaufkerzen), folgt ein simulierter ${spec.direction}-Markteinstieg über ${qtyText} am nächsten verfügbaren Tick.` +
    ` Stoppabstand ${stopLabel}, Zielabstand ${targetLabel}` +
    (isPct ? ' (bezogen auf den Signalschlusskurs).' : '.') +
    ` Abstände werden auf ganze Ticks gerundet und vom simulierten Fill aus angelegt. Nur ein Einstieg je Kreuzung.${fixedNote}`
  );
}

/**
 * Deterministic Pine Script v6 generator using strictly whitelisted templates (zero eval).
 * Note: Generating Pine text does NOT guarantee compilation or profitability; runtime
 * verification occurs separately in the Backtest Studio / TradingView.
 */
export function generateChartRulePineV6(
  spec: ChartRuleSpecV1,
  options: { includeStrictSymbolGuard?: boolean } = {}
): string {
  const { includeStrictSymbolGuard = false } = options;
  const long = spec.direction === 'Long';
  const marginPct = (100 / Math.max(1, spec.model.leverage)).toFixed(8);
  const hasTrend = spec.allOf.some((f) => f.left === 'close');
  const hasVol = spec.allOf.some((f) => f.left === 'volume');
  const isPct = spec.exits.unit === 'signal_close_fraction';

  let triggerExpr = 'ta.ema(close, 20)';
  let activeExpr = 'true';
  if (spec.trigger.right.kind === 'price') {
    triggerExpr = `${spec.trigger.right.value}`;
    activeExpr = `time >= ${spec.trigger.right.earliestBarOpenMs}`;
  } else if (spec.trigger.right.kind === 'highest_high') {
    triggerExpr = 'ta.highest(high, 20)[1]';
  } else if (spec.trigger.right.kind === 'lowest_low') {
    triggerExpr = 'ta.lowest(low, 20)[1]';
  }

  const stopDistExpr = isPct
    ? `close * ${spec.exits.stopDistance.toFixed(10)}`
    : `${spec.exits.stopDistance}`;
  const targetDistExpr = isPct
    ? `close * ${spec.exits.targetDistance.toFixed(10)}`
    : `${spec.exits.targetDistance}`;

  const stopExitPriceExpr = long
    ? `close - math.max(syminfo.mintick, math.round((${stopDistExpr}) / syminfo.mintick) * syminfo.mintick)`
    : `close + math.max(syminfo.mintick, math.round((${stopDistExpr}) / syminfo.mintick) * syminfo.mintick)`;
  const targetExitPriceExpr = long
    ? `close + math.max(syminfo.mintick, math.round((${targetDistExpr}) / syminfo.mintick) * syminfo.mintick)`
    : `close - math.max(syminfo.mintick, math.round((${targetDistExpr}) / syminfo.mintick) * syminfo.mintick)`;

  const tfMin = Math.max(1, Math.round(spec.market.barSeconds / 60));

  const lines: string[] = [
    '//@version=6',
    `// Chart-Rule Entwurf (schema: chart-rule/1, hash: ${spec.versionHash}) — NUR SIMULATION.`,
    `// Markt-Ziel: ${spec.market.intendedVenue} Linear Perpetual (${spec.market.symbol}, ${spec.market.timeframe}).`,
    '// Margin-Modell ohne reale Boersen-Hebelaenderung, Funding oder Liquidationsmodell.',
    `strategy("Chart-Rule | ${spec.market.symbol} | ${spec.direction} | ${spec.model.leverage}x", overlay=true, pyramiding=0, initial_capital=${spec.model.initialCapitalUSDT}, margin_long=${marginPct}, margin_short=${marginPct}, commission_type=strategy.commission.percent, commission_value=${spec.model.feePercentPerSide}, slippage=0, process_orders_on_close=false, calc_on_every_tick=false)`,
  ];

  if (includeStrictSymbolGuard) {
    lines.push(
      `if barstate.isfirst and (not chart.is_standard or not timeframe.isminutes or timeframe.multiplier != ${tfMin} or syminfo.basecurrency != "${spec.market.base}" or syminfo.currency != "${spec.market.quote}" or syminfo.pointvalue != 1)`,
      `    runtime.error("Pruefe lineares ${spec.market.base}/${spec.market.quote}-Instrument, 1 ${spec.market.base} je Einheit, Standard-${spec.market.timeframe}-Chart.")`
    );
  }

  lines.push(
    `float triggerLevel = ${triggerExpr}`,
    'float trendEma50 = ta.ema(close, 50)',
    'float priorVol20 = ta.sma(volume, 20)[1]',
    `bool crossed = ta.${long ? 'crossover' : 'crossunder'}(close, triggerLevel)`,
    `bool active = ${activeExpr}`,
    `bool signal = barstate.isconfirmed and active and bar_index >= 50 and crossed${
      hasTrend ? ` and close ${long ? '>' : '<'} trendEma50` : ''
    }${hasVol ? ' and not na(volume) and volume > priorVol20' : ''}`,
    'if signal and strategy.position_size == 0',
    `    float slPrice = ${stopExitPriceExpr}`,
    `    float tpPrice = ${targetExitPriceExpr}`,
    `    strategy.entry("Entry", strategy.${long ? 'long' : 'short'}, qty=${spec.order.quantityBase})`,
    '    strategy.exit("Bracket", from_entry="Entry", stop=slPrice, limit=tpPrice)',
    'plot(active ? triggerLevel : na, title="Trigger", color=color.blue)',
    ...(hasTrend ? ['plot(trendEma50, title="EMA 50", color=color.orange)'] : [])
  );

  return lines.join('\n') + '\n';
}

function computeEmaSeries(values: readonly number[], length: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < length) return out;
  const k = 2 / (length + 1);
  let sum = 0;
  for (let i = 0; i < length; i++) sum += values[i];
  let ema = sum / length;
  out[length - 1] = ema;
  for (let i = length; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/**
 * Independent deterministic reference evaluator for chart-rule/1.
 * Strictly causal (zero lookahead): confirmed bar signals never change when future bars are appended.
 */
export function evaluateChartRuleReference(
  candles: readonly OHLCVCandle[],
  spec: ChartRuleSpecV1
): ChartRuleReferenceResult {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const ema20 = computeEmaSeries(closes, 20);
  const ema50 = computeEmaSeries(closes, 50);
  const long = spec.direction === 'Long';
  const hasTrend = spec.allOf.some((f) => f.left === 'close');
  const hasVol = spec.allOf.some((f) => f.left === 'volume');
  const isPct = spec.exits.unit === 'signal_close_fraction';

  const triggerAt = (idx: number): number => {
    const right = spec.trigger.right;
    if (right.kind === 'price') return right.value;
    if (right.kind === 'ema_close') return ema20[idx];
    if (idx < 20) return NaN;
    if (right.kind === 'highest_high') {
      let maxH = -Infinity;
      for (let j = idx - 20; j < idx; j++) if (candles[j].high > maxH) maxH = candles[j].high;
      return maxH;
    }
    let minL = Infinity;
    for (let j = idx - 20; j < idx; j++) if (candles[j].low < minL) minL = candles[j].low;
    return minL;
  };

  const avgVolPrior20 = (idx: number): number => {
    if (idx < 20) return NaN;
    let sum = 0;
    for (let j = idx - 20; j < idx; j++) sum += candles[j].volume || 0;
    return sum / 20;
  };

  const signals: ChartRuleReferenceSignal[] = [];
  let ambiguousIntrabarCount = 0;
  let openTrade: ChartRuleReferenceSignal | null = null;

  for (let i = 1; i < n; i++) {
    const bar = candles[i];

    // 1. Evaluate open position exit on current bar
    if (openTrade) {
      const hitStop = long ? bar.low <= openTrade.stopPrice : bar.high >= openTrade.stopPrice;
      const hitTarget = long ? bar.high >= openTrade.targetPrice : bar.low <= openTrade.targetPrice;
      if (hitStop && hitTarget) {
        openTrade.exitBarIndex = i;
        openTrade.exitReason = 'AMBIGUOUS_INTRABAR';
        openTrade.ambiguousIntrabar = true;
        ambiguousIntrabarCount++;
        openTrade = null;
      } else if (hitStop) {
        openTrade.exitBarIndex = i;
        openTrade.exitReason = 'SL';
        openTrade = null;
      } else if (hitTarget) {
        openTrade.exitBarIndex = i;
        openTrade.exitReason = 'TP';
        openTrade = null;
      }
      continue;
    }

    // 2. Entry check on confirmed bar i (fills at next bar open i+1)
    if (i < spec.order.minimumPriorBars || i + 1 >= n) continue;
    if (spec.trigger.right.kind === 'price' && bar.time < spec.trigger.right.earliestBarOpenMs) {
      continue;
    }

    const prevTrig = triggerAt(i - 1);
    const currTrig = triggerAt(i);
    if (!Number.isFinite(prevTrig) || !Number.isFinite(currTrig)) continue;

    const prevClose = candles[i - 1].close;
    const currClose = bar.close;
    const crossed = long
      ? prevClose <= prevTrig && currClose > currTrig
      : prevClose >= prevTrig && currClose < currTrig;
    if (!crossed) continue;

    if (hasTrend) {
      const t50 = ema50[i];
      if (!Number.isFinite(t50)) continue;
      if (long ? !(currClose > t50) : !(currClose < t50)) continue;
    }

    if (hasVol) {
      const pv = avgVolPrior20(i);
      if (!Number.isFinite(pv) || !(bar.volume > pv)) continue;
    }

    const fillPrice = candles[i + 1].open;
    const distStop = isPct ? currClose * spec.exits.stopDistance : spec.exits.stopDistance;
    const distTarget = isPct ? currClose * spec.exits.targetDistance : spec.exits.targetDistance;
    const stopPrice = long ? fillPrice - distStop : fillPrice + distStop;
    const targetPrice = long ? fillPrice + distTarget : fillPrice - distTarget;

    openTrade = {
      barIndex: i,
      timeMs: bar.time,
      signalClose: currClose,
      fillPrice,
      stopPrice,
      targetPrice,
      exitBarIndex: null,
      exitReason: 'OPEN',
      ambiguousIntrabar: false,
    };
    signals.push(openTrade);
  }

  return {
    signals,
    ambiguousIntrabarCount,
    totalTrades: signals.length,
  };
}

/**
 * Converts a validated chart-rule/1 specification into an OMEGA NIO StrategyDefinition
 * so it can be stored in the library and immediately opened & run in Backtest Studio.
 */
export function buildStrategyDefinitionFromChartRule(
  spec: ChartRuleSpecV1,
  baseStrategy: StrategyDefinition,
  customName?: string
): StrategyDefinition {
  const triggerTag =
    spec.trigger.right.kind === 'price'
      ? 'Preislinie'
      : spec.trigger.right.kind === 'ema_close'
      ? 'EMA20'
      : '20er-Breakout';
  const pineSource = generateChartRulePineV6(spec, { includeStrictSymbolGuard: false });
  const id = `chart_rule_${spec.versionHash.slice(0, 10)}`;

  return {
    ...baseStrategy,
    id,
    name: customName?.trim() || `${spec.market.base} ${spec.direction} ${triggerTag} (${spec.model.leverage}×)`,
    idea: buildPlainGermanRuleText(spec),
    symbol: spec.market.symbol,
    timeframe: spec.market.timeframe,
    direction: spec.direction === 'Long' ? 'LONG' : 'SHORT',
    initialCapital: spec.model.initialCapitalUSDT,
    leverage: spec.model.leverage,
    feePct: spec.model.feePercentPerSide,
    slippageBps: 0,
    maxConcurrentTrades: 1,
    pineSource,
    pineInputs: undefined,
    updatedAt: Date.now(),
  };
}
