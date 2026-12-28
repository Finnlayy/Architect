/**
 * Client outbound helper — routes writes through server KrakenGateway API.
 * PAPER vs LIVE is decided server-side; same interface for all modules.
 */

import { ExecutionOrder, JudgeVerdict, KrakenOutboundLogEntry, KrakenAddOrderPayload } from '../types/trading';
import { SymbolRouter, type KrakenVenue } from '../data/symbolRouter';
import { tradingAuthHeaders } from './pionexApi';

export function toKrakenPair(symbol: string): string {
  return SymbolRouter.toRestPair(symbol);
}

function routeToOrderType(route: string): {
  ordertype: 'limit' | 'market';
  oflags?: string;
  timeinforce?: string;
} {
  switch (route) {
    case 'DIRECT_DMA':
      return { ordertype: 'market', oflags: 'fciq' };
    case 'ICEBERG_PASSIVE':
      return { ordertype: 'limit', oflags: 'post', timeinforce: 'GTC' };
    case 'TWAP_SLICER':
    case 'VWAP_ALGO':
      return { ordertype: 'limit', timeinforce: 'IOC' };
    default:
      return { ordertype: 'limit', timeinforce: 'GTC' };
  }
}

export function buildAddOrderPayload(
  order: ExecutionOrder,
  verdict: JudgeVerdict
): KrakenAddOrderPayload {
  const meta = routeToOrderType(verdict.executionRoute);
  const volume =
    order.quantity < 1
      ? order.quantity.toFixed(8).replace(/\.?0+$/, '')
      : String(order.quantity);

  const payload: KrakenAddOrderPayload = {
    pair: toKrakenPair(order.symbol),
    type: (order.side === 'BUY' ? 'buy' : 'sell') as 'buy' | 'sell',
    ordertype: meta.ordertype,
    volume,
    userref: Math.abs(
      Number.parseInt(order.id.replace(/\D/g, '').slice(-8) || '1', 10)
    ),
    cl_ord_id: order.id,
  };
  if (meta.ordertype === 'limit') {
    payload.price = String(verdict.executionParams.limitPrice);
  }
  if (meta.oflags) payload.oflags = meta.oflags;
  if (meta.timeinforce) payload.timeinforce = meta.timeinforce;
  return payload;
}

/** Local preview entry (before server ack). */
export function buildKrakenOutboundEntry(
  order: ExecutionOrder,
  verdict: JudgeVerdict,
  venue?: KrakenVenue
): KrakenOutboundLogEntry {
  const resolvedVenue = SymbolRouter.resolveExecutionVenue(order.symbol, venue);
  const payload = buildAddOrderPayload(order, verdict);
  return {
    id: `OUT-${order.id}`,
    timestamp: order.timestamp,
    venue: resolvedVenue,
    mode: 'PAPER_DRY_RUN',
    transmitted: false,
    endpoint:
      resolvedVenue === 'Kraken Pro'
        ? 'https://futures.kraken.com/derivatives/api/v3/sendorder'
        : 'https://api.kraken.com/0/private/AddOrder',
    method: 'POST',
    orderId: order.id,
    signalId: order.signalId,
    symbol: order.symbol,
    side: order.side,
    executionRoute: verdict.executionRoute,
    urgency: verdict.executionParams.urgency,
    sliceCount: verdict.executionParams.sliceCount,
    limitPrice: verdict.executionParams.limitPrice,
    maxSlippageBps: verdict.executionParams.maxSlippageBps,
    payload,
    httpBody: new URLSearchParams(
      Object.entries(payload).map(([k, v]) => [k, String(v)])
    ).toString(),
  };
}

/**
 * Bidirectional write via server gateway (PAPER dry-run or LIVE private API).
 */
export async function submitViaGateway(
  order: ExecutionOrder,
  verdict: JudgeVerdict,
  venue?: KrakenVenue
): Promise<KrakenOutboundLogEntry> {
  const resolvedVenue = SymbolRouter.resolveExecutionVenue(order.symbol, venue);
  const meta = routeToOrderType(verdict.executionRoute);

  try {
    const res = await fetch('/api/kraken/gateway/order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await tradingAuthHeaders() },
      body: JSON.stringify({
        action: 'AddOrder',
        symbol: order.symbol,
        venue: resolvedVenue,
        side: order.side,
        ordertype: meta.ordertype,
        volume: order.quantity,
        price: verdict.executionParams.limitPrice,
        oflags: meta.oflags,
        timeinforce: meta.timeinforce,
        userref: Math.abs(
          Number.parseInt(order.id.replace(/\D/g, '').slice(-8) || '1', 10)
        ),
        cl_ord_id: order.id,
        orderId: order.id,
        signalId: order.signalId,
        executionRoute: verdict.executionRoute,
        urgency: verdict.executionParams.urgency,
        sliceCount: verdict.executionParams.sliceCount,
        limitPrice: verdict.executionParams.limitPrice,
        maxSlippageBps: verdict.executionParams.maxSlippageBps,
      }),
    });
    const data = await res.json();
    if (data?.outbound) return data.outbound as KrakenOutboundLogEntry;
  } catch {
    /* fall through to local PAPER preview */
  }

  return buildKrakenOutboundEntry(order, verdict, resolvedVenue);
}

export async function publishOutboundEntry(entry: KrakenOutboundLogEntry): Promise<void> {
  try {
    await fetch('/api/kraken/outbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await tradingAuthHeaders() },
      body: JSON.stringify(entry),
    });
  } catch {
    // Monitor must never break the trading loop
  }
}
