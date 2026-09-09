import { OrderbookData, PortfolioState, Position, ExecutionOrder, JudgeVerdict } from '../types/trading';
import { SymbolRouter } from '../data/symbolRouter';

/** Empty offline shell — never invents a mid that looks like a live Kraken print */
export function createEmptyBook(symbol: string): OrderbookData {
  return {
    symbol,
    lastPrice: 0,
    priceChange24h: 0,
    high24h: 0,
    low24h: 0,
    volume24h: 0,
    spread: 0,
    spreadBps: 0,
    bids: [],
    asks: [],
    recentTrades: [],
  };
}

/**
 * Initial client market map from SymbolRouter (bootstrap seed until universe hydrate).
 * Prices stay 0 / empty until the live Kraken stream or REST snapshot arrives.
 */
export function createInitialMarketData(): Record<string, OrderbookData> {
  const markets: Record<string, OrderbookData> = {};
  const symbols = SymbolRouter.symbols();
  for (const symbol of symbols.length ? symbols : ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD']) {
    markets[symbol] = createEmptyBook(symbol);
  }
  return markets;
}

/**
 * @deprecated Fake books masquerading as live markets are forbidden (ZERO-DUMMY).
 */
export function createMockBook(
  symbol: string,
  _midPrice?: number,
  _tickSize?: number,
  _volume24h?: number
): OrderbookData {
  return createEmptyBook(symbol);
}

/** Offline gate: never invent stochastic mid prices. */
export function simulateTick(
  previous: Record<string, OrderbookData>
): Record<string, OrderbookData> {
  return previous;
}

export function createInitialPortfolio(): PortfolioState {
  return {
    cashUsd: 500000,
    navUsd: 500000,
    grossLeverage: 0,
    netLeverage: 0,
    realizedPnl: 0,
    unrealizedPnl: 0,
    totalTrades: 0,
    winningTrades: 0,
    losingTrades: 0,
    peakNav: 500000,
    currentDrawdownPct: 0,
    maxDrawdownPct: 0,
    dailyPnlPct: 0,
    sharpeRatio: 1.85,
    var99Usd: 12500,
    cvar99Usd: 18200,
    positions: [],
  };
}

export function executeVerdict(
  verdict: JudgeVerdict,
  portfolio: PortfolioState,
  book: OrderbookData | undefined
): { updatedPortfolio: PortfolioState; executedOrder: ExecutionOrder | null } {
  if (verdict.status === 'REJECTED' || verdict.approvedSizeUsd <= 0 || !book || !(book.lastPrice > 0)) {
    return { updatedPortfolio: portfolio, executedOrder: null };
  }

  const midPrice = book.lastPrice;
  const isBuy = verdict.direction === 'LONG';
  const baseSlippageBps = book.spreadBps / 2 + (verdict.approvedSizeUsd / 200000) * 1.5;
  const effectiveSlippageBps = Math.min(
    verdict.executionParams.maxSlippageBps,
    baseSlippageBps
  );
  const slippageMultiplier = isBuy
    ? 1 + effectiveSlippageBps / 10000
    : 1 - effectiveSlippageBps / 10000;
  const filledPrice = Math.round(midPrice * slippageMultiplier * 1e8) / 1e8;

  const quantity = Math.round((verdict.approvedSizeUsd / filledPrice) * 1e8) / 1e8;
  const feeUsd = Math.round(verdict.approvedSizeUsd * 0.0003 * 100) / 100;

  const executedOrder: ExecutionOrder = {
    id: `ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    signalId: verdict.signalId,
    timestamp: Date.now(),
    symbol: verdict.symbol,
    side: isBuy ? 'BUY' : 'SELL',
    quantity,
    filledPrice,
    slippageBps: Math.round(effectiveSlippageBps * 10) / 10,
    feeUsd,
    status: 'FILLED',
    executionRoute: verdict.executionRoute,
  };

  const existingPosIndex = portfolio.positions.findIndex((p) => p.symbol === verdict.symbol);
  let updatedPositions = [...portfolio.positions];
  let realizedPnlDelta = 0;
  let winningDelta = 0;
  let losingDelta = 0;
  let cashUsd = portfolio.cashUsd - feeUsd;

  if (existingPosIndex >= 0) {
    const currentPos = updatedPositions[existingPosIndex];
    if (currentPos.direction === verdict.direction) {
      const totalQty = currentPos.quantity + quantity;
      const avgEntry =
        (currentPos.entryPrice * currentPos.quantity + filledPrice * quantity) / totalQty;
      updatedPositions[existingPosIndex] = {
        ...currentPos,
        quantity: Math.round(totalQty * 1e8) / 1e8,
        entryPrice: Math.round(avgEntry * 1e8) / 1e8,
        allocatedUsd: currentPos.allocatedUsd + verdict.approvedSizeUsd,
        currentPrice: filledPrice,
      };
      cashUsd -= isBuy ? verdict.approvedSizeUsd : -verdict.approvedSizeUsd;
    } else {
      const closedQty = Math.min(currentPos.quantity, quantity);
      const pnl =
        currentPos.direction === 'LONG'
          ? (filledPrice - currentPos.entryPrice) * closedQty
          : (currentPos.entryPrice - filledPrice) * closedQty;
      realizedPnlDelta = pnl;
      if (realizedPnlDelta > 0) winningDelta = 1;
      else losingDelta = 1;
      cashUsd += pnl;

      if (quantity >= currentPos.quantity) {
        updatedPositions.splice(existingPosIndex, 1);
      } else {
        const remainingQty = currentPos.quantity - quantity;
        updatedPositions[existingPosIndex] = {
          ...currentPos,
          quantity: Math.round(remainingQty * 1e8) / 1e8,
          allocatedUsd: Math.round(remainingQty * currentPos.entryPrice),
          currentPrice: filledPrice,
        };
      }
    }
  } else {
    const stopDistance = filledPrice * 0.015;
    const takeDistance = filledPrice * 0.035;
    const newPosition: Position = {
      symbol: verdict.symbol,
      direction: verdict.direction as 'LONG' | 'SHORT',
      quantity,
      entryPrice: filledPrice,
      currentPrice: filledPrice,
      unrealizedPnl: 0,
      unrealizedPnlPct: 0,
      allocatedUsd: verdict.approvedSizeUsd,
      openedAt: Date.now(),
      strategyId: verdict.strategyId,
      stopLossPrice: isBuy ? filledPrice - stopDistance : filledPrice + stopDistance,
      takeProfitPrice: isBuy ? filledPrice + takeDistance : filledPrice - takeDistance,
    };
    updatedPositions.push(newPosition);
    cashUsd -= isBuy ? verdict.approvedSizeUsd : -verdict.approvedSizeUsd;
  }

  const next: PortfolioState = {
    ...portfolio,
    cashUsd,
    positions: updatedPositions,
    realizedPnl: portfolio.realizedPnl + realizedPnlDelta,
    totalTrades: portfolio.totalTrades + 1,
    winningTrades: portfolio.winningTrades + winningDelta,
    losingTrades: portfolio.losingTrades + losingDelta,
  };

  return {
    updatedPortfolio: recalculatePortfolio(next, { [verdict.symbol]: book }),
    executedOrder,
  };
}

export function recalculatePortfolio(
  portfolio: PortfolioState,
  markets: Record<string, OrderbookData>
): PortfolioState {
  let totalUnrealized = 0;
  let gross = 0;
  let net = 0;

  const positions = portfolio.positions.map((pos) => {
    const book = markets[pos.symbol];
    const px = book && book.lastPrice > 0 ? book.lastPrice : pos.currentPrice;
    const diff =
      pos.direction === 'LONG' ? px - pos.entryPrice : pos.entryPrice - px;
    const unrealizedPnl = Math.round(diff * pos.quantity * 100) / 100;
    const unrealizedPnlPct =
      pos.allocatedUsd > 0
        ? Math.round((unrealizedPnl / pos.allocatedUsd) * 10000) / 100
        : 0;
    totalUnrealized += unrealizedPnl;
    gross += Math.abs(pos.allocatedUsd);
    net += pos.direction === 'LONG' ? pos.allocatedUsd : -pos.allocatedUsd;
    return { ...pos, currentPrice: px, unrealizedPnl, unrealizedPnlPct };
  });

  const navUsd = Math.round((portfolio.cashUsd + totalUnrealized) * 100) / 100;
  const peakNav = Math.max(portfolio.peakNav || navUsd, navUsd);
  const dd = peakNav > 0 ? ((peakNav - navUsd) / peakNav) * 100 : 0;

  return {
    ...portfolio,
    positions,
    unrealizedPnl: Math.round(totalUnrealized * 100) / 100,
    navUsd,
    grossLeverage: navUsd > 0 ? Math.round((gross / navUsd) * 100) / 100 : 0,
    netLeverage: navUsd > 0 ? Math.round((net / navUsd) * 100) / 100 : 0,
    peakNav,
    currentDrawdownPct: Math.round(dd * 100) / 100,
    maxDrawdownPct: Math.max(portfolio.maxDrawdownPct || 0, dd),
  };
}
