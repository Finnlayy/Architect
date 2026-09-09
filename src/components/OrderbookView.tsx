import React, { useMemo, useState } from 'react';
import {
  Layers,
  Activity,
  RefreshCw,
  Radio,
  History,
} from 'lucide-react';
import { OrderbookData } from '../types/trading';
import { SymbolRouter } from '../data/symbolRouter';

interface OrderbookViewProps {
  markets: Record<string, OrderbookData>;
  onOpenConnectionHistory?: () => void;
  krakenStatus?: {
    status: 'LIVE' | 'CONNECTING' | 'FALLBACK_REST' | 'OFFLINE';
    source: string;
    latencyMs: number;
    messagesCount: number;
    lastTickTime?: Date | null;
    onReconnect?: () => void;
    isRealData?: boolean;
    reconnectAttempt?: number;
    nextRetryDelayMs?: number | null;
  };
}

export const OrderbookView: React.FC<OrderbookViewProps> = ({
  markets,
  onOpenConnectionHistory,
  krakenStatus,
}) => {
  const symbols = Object.keys(markets).sort();
  const [activeSymbol, setActiveSymbol] = useState<string>(
    markets['BTC/USD'] ? 'BTC/USD' : symbols[0] || 'BTC/USD'
  );
  const [query, setQuery] = useState('');
  const [venueFilter, setVenueFilter] = useState<'ALL' | 'Kraken' | 'Kraken Pro'>('ALL');

  const quickSymbols = useMemo(() => {
    const pri = ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD', 'PF_XBTUSD', 'PF_ETHUSD'];
    return pri.filter((s) => markets[s]);
  }, [markets]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return symbols.filter((sym) => {
      const venue = SymbolRouter.venueOf(sym);
      if (venueFilter !== 'ALL' && venue !== venueFilter) return false;
      if (!q) return true;
      return sym.toUpperCase().includes(q);
    });
  }, [symbols, query, venueFilter]);

  const book = markets[activeSymbol] || markets['BTC/USD'] || markets[symbols[0]];
  if (!book) return null;

  const liveWithPrice = symbols.filter((s) => markets[s]?.lastPrice > 0).length;
  const maxBidTotal = book.bids.length > 0 ? book.bids[book.bids.length - 1].total : 1;
  const maxAskTotal = book.asks.length > 0 ? book.asks[book.asks.length - 1].total : 1;
  const maxDepthTotal = Math.max(maxBidTotal, maxAskTotal, 0.001);

  const topBidsVol = book.bids.slice(0, 5).reduce((acc, b) => acc + b.size, 0);
  const topAsksVol = book.asks.slice(0, 5).reduce((acc, a) => acc + a.size, 0);
  const imbalanceRatio = topBidsVol / Math.max(topAsksVol, 0.001);
  const vpinEstimate = Math.min(
    0.85,
    Math.abs(topBidsVol - topAsksVol) / (topBidsVol + topAsksVol + 0.001)
  );

  const isLive = krakenStatus?.status === 'LIVE' && !!krakenStatus?.isRealData;
  const isOffline = krakenStatus?.status === 'OFFLINE' || (!isLive && !krakenStatus?.isRealData);
  const statusLabel = isLive ? 'LIVE VERBUNDEN' : isOffline ? 'OFFLINE' : 'VERBINDE...';
  const statusClass = isLive
    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
    : isOffline
      ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
      : 'bg-amber-500/10 border-amber-500/30 text-amber-400';

  const activeVenue = SymbolRouter.venueOf(book.symbol);

  return (
    <div className="space-y-4">
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono text-xs">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-slate-800 border border-slate-700">
            <Radio className={`w-4 h-4 ${isLive ? 'text-emerald-400 animate-pulse' : 'text-amber-400'}`} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-100 uppercase tracking-wide">
                Kraken L2 Market Stream
              </span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusClass}`}>
                {statusLabel}
              </span>
            </div>
            <div className="text-slate-400 mt-0.5">
              {liveWithPrice}/{symbols.length} symbols with live marks · router{' '}
              {SymbolRouter.snapshot().spotCount} spot / {SymbolRouter.snapshot().proCount} pro
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-slate-950 px-2.5 py-1 rounded border border-slate-800 text-[11px]">
            <span className="text-slate-500">Lat:</span>{' '}
            <span className="text-emerald-400 font-bold">{krakenStatus?.latencyMs ?? 1.2} ms</span>
          </div>
          <div className="bg-slate-950 px-2.5 py-1 rounded border border-slate-800 text-[11px]">
            <span className="text-slate-500">Ticks:</span>{' '}
            <span className="text-slate-200 font-bold">#{krakenStatus?.messagesCount ?? 0}</span>
          </div>
          {onOpenConnectionHistory && (
            <button
              onClick={onOpenConnectionHistory}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-colors text-xs font-mono"
            >
              <History className="w-3 h-3 text-amber-400" />
              <span>Diagnostik</span>
            </button>
          )}
          {krakenStatus?.onReconnect && (
            <button
              onClick={krakenStatus.onReconnect}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Neu verbinden</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-lg p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {quickSymbols.map((sym) => {
            const m = markets[sym];
            const isSelected = activeSymbol === sym;
            return (
              <button
                key={sym}
                onClick={() => setActiveSymbol(sym)}
                className={`px-3 py-1.5 rounded text-xs font-mono font-bold transition-colors flex items-center gap-2 ${
                  isSelected
                    ? 'bg-slate-800 text-amber-400 border border-slate-700'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <span>{sym}</span>
                <span className="text-[11px] text-slate-100 font-normal">
                  {m?.lastPrice > 0 ? `$${m.lastPrice.toLocaleString()}` : '—'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search universe (e.g. SOL, PF_ETH)"
            className="flex-1 min-w-[12rem] bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
          />
          {(['ALL', 'Kraken', 'Kraken Pro'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVenueFilter(v)}
              className={`text-[10px] px-2 py-1 rounded border ${
                venueFilter === v
                  ? 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                  : 'border-slate-700 text-slate-400'
              }`}
            >
              {v}
            </button>
          ))}
          <span className="text-[10px] font-mono text-slate-500">{filtered.length} shown</span>
        </div>

        <div className="max-h-28 overflow-y-auto flex flex-wrap gap-1.5">
          {filtered.slice(0, 80).map((sym) => {
            const m = markets[sym];
            const isSelected = activeSymbol === sym;
            return (
              <button
                key={sym}
                onClick={() => setActiveSymbol(sym)}
                className={`px-2 py-1 rounded text-[10px] font-mono transition-colors ${
                  isSelected
                    ? 'bg-slate-800 text-amber-400 border border-slate-700'
                    : 'text-slate-500 hover:text-slate-200 border border-transparent hover:border-slate-800'
                }`}
                title={`${SymbolRouter.venueOf(sym)} · ${m?.lastPrice || 0}`}
              >
                {sym}
              </button>
            );
          })}
          {filtered.length > 80 && (
            <span className="text-[10px] text-slate-500 self-center px-2">
              +{filtered.length - 80} more — refine search
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
          <div className="flex items-center gap-1 bg-slate-950 px-2.5 py-1 rounded border border-slate-800">
            <span className="text-slate-400">Venue:</span>
            <span className="text-slate-200 font-bold">{activeVenue}</span>
          </div>
          <div className="flex items-center gap-1 bg-slate-950 px-2.5 py-1 rounded border border-slate-800">
            <span className="text-slate-400">Spread:</span>
            <span className="text-slate-200 font-bold">${book.spread.toFixed(2)}</span>
            <span className="text-amber-400 text-[10px]">({book.spreadBps} bps)</span>
          </div>
          <div className="flex items-center gap-1 bg-slate-950 px-2.5 py-1 rounded border border-slate-800">
            <span className="text-slate-400">L2 Imbalance:</span>
            <span
              className={`font-bold ${
                imbalanceRatio > 1.2
                  ? 'text-emerald-400'
                  : imbalanceRatio < 0.8
                    ? 'text-rose-400'
                    : 'text-slate-200'
              }`}
            >
              {imbalanceRatio.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center gap-1 bg-slate-950 px-2.5 py-1 rounded border border-slate-800">
            <span className="text-slate-400">VPIN:</span>
            <span className={`font-bold ${vpinEstimate > 0.4 ? 'text-rose-400' : 'text-emerald-400'}`}>
              {vpinEstimate.toFixed(3)}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-slate-900 border border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              <h3 className="text-xs font-bold font-mono text-slate-200 uppercase tracking-wider">
                Level-2 Deep Orderbook ({book.symbol})
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              24h Vol: ${(book.volume24h / 1000000).toFixed(1)}M · last{' '}
              {book.lastPrice > 0 ? `$${book.lastPrice.toLocaleString()}` : '—'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="flex justify-between text-[11px] font-mono text-slate-400 mb-2 border-b border-slate-800/80 pb-1">
                <span>TOTAL</span>
                <span>SIZE</span>
                <span>BID</span>
              </div>
              {book.bids.length === 0 ? (
                <div className="text-[11px] text-slate-500 font-mono py-4">No bid levels yet</div>
              ) : (
                book.bids.map((lvl, i) => (
                  <div key={`b-${i}`} className="relative flex justify-between text-xs font-mono py-0.5">
                    <div
                      className="absolute inset-y-0 right-0 bg-emerald-500/10"
                      style={{ width: `${(lvl.total / maxDepthTotal) * 100}%` }}
                    />
                    <span className="relative text-slate-400">{lvl.total}</span>
                    <span className="relative text-slate-200">{lvl.size}</span>
                    <span className="relative text-emerald-400 font-bold">{lvl.price}</span>
                  </div>
                ))
              )}
            </div>
            <div>
              <div className="flex justify-between text-[11px] font-mono text-slate-400 mb-2 border-b border-slate-800/80 pb-1">
                <span>ASK</span>
                <span>SIZE</span>
                <span>TOTAL</span>
              </div>
              {book.asks.length === 0 ? (
                <div className="text-[11px] text-slate-500 font-mono py-4">No ask levels yet</div>
              ) : (
                book.asks.map((lvl, i) => (
                  <div key={`a-${i}`} className="relative flex justify-between text-xs font-mono py-0.5">
                    <div
                      className="absolute inset-y-0 left-0 bg-rose-500/10"
                      style={{ width: `${(lvl.total / maxDepthTotal) * 100}%` }}
                    />
                    <span className="relative text-rose-400 font-bold">{lvl.price}</span>
                    <span className="relative text-slate-200">{lvl.size}</span>
                    <span className="relative text-slate-400">{lvl.total}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-4">
          <div className="flex items-center gap-2 mb-3 border-b border-slate-800 pb-2">
            <Activity className="w-4 h-4 text-amber-400" />
            <h3 className="text-xs font-bold font-mono text-slate-200 uppercase tracking-wider">
              Recent Trades
            </h3>
          </div>
          <div className="space-y-1 max-h-80 overflow-y-auto">
            {book.recentTrades.length === 0 ? (
              <div className="text-[11px] text-slate-500 font-mono py-4">Waiting for trade tape…</div>
            ) : (
              book.recentTrades.map((t) => (
                <div key={t.id} className="flex justify-between text-xs font-mono">
                  <span className={t.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>
                    {t.side}
                  </span>
                  <span className="text-slate-200">{t.price}</span>
                  <span className="text-slate-400">{t.size}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
