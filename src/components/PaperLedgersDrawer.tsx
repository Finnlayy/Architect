import React, { useCallback, useEffect, useState } from 'react';
import {
  AllPaperBooksResponse,
  fetchAllStrategyPaperBooks,
  IsolatedStrategyPaperBookDto,
} from '../services/krakenCliProxyRegistry';
import {
  ArrowRightLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Database,
  Layers,
  RefreshCw,
  RotateCcw,
  Shield,
  X,
} from 'lucide-react';
import { liveStatusMeta } from './propChallengeShared';

interface PaperLedgersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeStrategyId: string;
  onSelectStrategyLedger: (strategyId: string) => void;
  onResetStrategyLedger: (strategyId: string, initialCapital: number) => Promise<void>;
  onOpenPropArena?: () => void;
}

function fmtUsd(val: number, signed = false): string {
  const num = Number.isFinite(val) ? val : 0;
  const abs = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    return `${num >= 0 ? '+' : '-'}$${abs}`;
  }
  return `${num < 0 ? '-' : ''}$${abs}`;
}

export const PaperLedgersDrawer: React.FC<PaperLedgersDrawerProps> = ({
  isOpen,
  onClose,
  activeStrategyId,
  onSelectStrategyLedger,
  onResetStrategyLedger,
  onOpenPropArena,
}) => {
  const [data, setData] = useState<AllPaperBooksResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<'ALL' | 'ACTIVE_TRADES' | 'PROP'>('ALL');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmResetId, setConfirmResetId] = useState<string | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);

  const loadBooks = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    setError(null);
    try {
      const payload = await fetchAllStrategyPaperBooks();
      setData(payload);
      setExpandedIds((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const next: Record<string, boolean> = {};
        for (const b of payload.books) {
          if (b.strategyId === activeStrategyId || b.positions_count > 0) {
            next[b.strategyId] = true;
          }
        }
        return next;
      });
    } catch (err: any) {
      setError(err?.message || 'Paper Ledgers konnten nicht geladen werden.');
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [activeStrategyId]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmResetId(null);
      return;
    }
    void loadBooks(false);
    const timer = window.setInterval(() => {
      void loadBooks(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [isOpen, loadBooks]);

  if (!isOpen) return null;

  const books = data?.books || [];
  const propLedgers = data?.propLiveLedgers || [];
  const totals = data?.totals;

  const filteredBooks: IsolatedStrategyPaperBookDto[] =
    activeFilter === 'ACTIVE_TRADES'
      ? books.filter((b) => b.positions_count > 0 || b.trades_count > 0)
      : books;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleConfirmReset = async (book: IsolatedStrategyPaperBookDto) => {
    setResettingId(book.strategyId);
    try {
      await onResetStrategyLedger(book.strategyId, book.initial_balance || 100);
      setConfirmResetId(null);
      await loadBooks(true);
    } finally {
      setResettingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex justify-end select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-[#0C1017] border-l border-[#1B2230] h-full flex flex-col text-[#E6EDF3]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1B2230] bg-[#07090E]">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#00E5FF]" />
            <span className="text-xs font-bold tracking-wider uppercase">
              SEPARATE PAPER LEDGERS (ISOLIERTE STRATEGY PAPER BOOKS)
            </span>
            {data?.lakeInfo && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 bg-[#131924] border border-[#263042] text-[#00E5FF]">
                {data.lakeInfo.backend === 'REDIS_OFFLINE' ? 'Redis nicht verbunden' : 'Redis'} ·{' '}
                {books.length} Ledgers
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadBooks(false)}
              disabled={isLoading}
              className="px-2 py-1 bg-[#131924] hover:bg-[#1B2230] border border-[#263042] text-[#00E5FF] text-[10px] font-mono font-bold flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
              <span>SYNC</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#8B95A5] hover:text-[#E6EDF3] border border-[#1B2230] bg-[#0C1017]"
              aria-label="Separate Paper Ledgers schließen"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Aggregate Portfolio Telemetry Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-px bg-[#1B2230] border-b border-[#1B2230] font-mono tabular-nums text-[11px]">
          <div className="bg-[#07090E] px-3 py-2">
            <div className="text-[9px] text-[#8B95A5] uppercase">GESAMT NAV</div>
            <div className="text-sm font-bold text-[#E6EDF3]">
              {totals ? fmtUsd(totals.totalNavUsd) : '—'}
            </div>
            <div className="text-[9px] text-[#566173]">
              Basis: {totals ? fmtUsd(totals.totalInitialCapitalUsd) : '—'}
            </div>
          </div>
          <div className="bg-[#07090E] px-3 py-2">
            <div className="text-[9px] text-[#8B95A5] uppercase">FREIES CASH</div>
            <div className="text-sm font-bold text-[#00E5FF]">
              {totals ? fmtUsd(totals.totalCashUsd) : '—'}
            </div>
            <div className="text-[9px] text-[#566173]">{books.length} Bücher</div>
          </div>
          <div className="bg-[#07090E] px-3 py-2">
            <div className="text-[9px] text-[#8B95A5] uppercase">UNREAL. PNL</div>
            <div
              className={`text-sm font-bold ${
                (totals?.totalUnrealizedPnl || 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
              }`}
            >
              {totals ? fmtUsd(totals.totalUnrealizedPnl, true) : '—'}
            </div>
            <div className="text-[9px] text-[#566173]">Live Mark-to-Market</div>
          </div>
          <div className="bg-[#07090E] px-3 py-2">
            <div className="text-[9px] text-[#8B95A5] uppercase">REALIZED PNL</div>
            <div
              className={`text-sm font-bold ${
                (totals?.totalRealizedPnl || 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
              }`}
            >
              {totals ? fmtUsd(totals.totalRealizedPnl, true) : '—'}
            </div>
            <div className="text-[9px] text-[#566173]">{totals?.totalTradesCount ?? 0} Trades</div>
          </div>
          <div className="bg-[#07090E] px-3 py-2">
            <div className="text-[9px] text-[#8B95A5] uppercase">OFFENE POSITIONEN</div>
            <div className="text-sm font-bold text-[#E6EDF3]">
              {totals?.totalOpenPositions ?? 0}
            </div>
            <div className="text-[9px] text-[#566173]">Prop Live: {propLedgers.length}</div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-[#1B2230] bg-[#0C1017] font-mono text-[10px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveFilter('ALL')}
              className={`px-2.5 py-1 border font-bold uppercase transition-colors ${
                activeFilter === 'ALL'
                  ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]'
                  : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              ALLE STRATEGY LEDGERS ({books.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('ACTIVE_TRADES')}
              className={`px-2.5 py-1 border font-bold uppercase transition-colors ${
                activeFilter === 'ACTIVE_TRADES'
                  ? 'bg-[#089981]/15 border-[#089981] text-[#089981]'
                  : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              MIT TRADES / POS. ({books.filter((b) => b.positions_count > 0 || b.trades_count > 0).length})
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('PROP')}
              className={`px-2.5 py-1 border font-bold uppercase transition-colors ${
                activeFilter === 'PROP'
                  ? 'bg-[#F59E0B]/15 border-[#F59E0B] text-[#F59E0B]'
                  : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              PROP LIVE PAPER ({propLedgers.length})
            </button>
          </div>
          <span className="text-[#566173] hidden sm:inline">
            Auto-Refresh 5s · Jede Strategie besitzt ein isoliertes Ledger
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 font-mono text-xs">
          {error && (
            <div className="bg-[#F23645]/10 border border-[#F23645] text-[#F23645] px-3 py-2 text-[11px]">
              {error}
            </div>
          )}

          {activeFilter !== 'PROP' ? (
            filteredBooks.length === 0 ? (
              <div className="bg-[#07090E] border border-[#1B2230] p-6 text-center text-[#8B95A5] text-xs">
                {isLoading
                  ? 'Lade isolierte Paper Ledgers aus Redis Paper Lake...'
                  : 'Keine passenden separaten Paper Ledgers vorhanden.'}
              </div>
            ) : (
              filteredBooks.map((book) => {
                const isActive = book.strategyId === activeStrategyId;
                const isExpanded = Boolean(expandedIds[book.strategyId]);
                const totalBookPnl = book.current_value - book.initial_balance;
                const isPositive = totalBookPnl >= 0;

                return (
                  <div
                    key={book.redisKey}
                    className={`bg-[#07090E] border transition-colors ${
                      isActive ? 'border-[#00E5FF]' : 'border-[#1B2230]'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230]/70">
                      <button
                        type="button"
                        onClick={() => toggleExpand(book.strategyId)}
                        className="flex items-center gap-2 text-left min-w-0 flex-1"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[#8B95A5] shrink-0" />
                        )}
                        <BookOpen
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActive ? 'text-[#00E5FF]' : 'text-[#089981]'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-[#E6EDF3] truncate">
                              {book.strategyName}
                            </span>
                            {isActive && (
                              <span className="text-[9px] px-1.5 py-0.2 bg-[#00E5FF]/20 border border-[#00E5FF] text-[#00E5FF] font-bold">
                                AKTIVES LEDGER
                              </span>
                            )}
                            <span className="text-[10px] px-1.5 py-0.2 bg-[#131924] border border-[#263042] text-[#8B95A5]">
                              {book.symbol} · {book.timeframe}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#566173] flex items-center gap-1.5 mt-0.5">
                            <Database className="w-2.5 h-2.5" />
                            <span>{book.redisKey}</span>
                            <span>·</span>
                            <span>
                              Update:{' '}
                              {new Date(book.updatedAt).toLocaleTimeString('de-DE', {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </span>
                          </div>
                        </div>
                      </button>

                      {/* Actions */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        {book.isSavedStrategy && !isActive && (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStrategyLedger(book.strategyId);
                              onClose();
                            }}
                            className="px-2 py-1 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 border border-[#00E5FF] text-[#00E5FF] text-[10px] font-bold flex items-center gap-1"
                          >
                            <ArrowRightLeft className="w-3 h-3" />
                            <span>ÖFFNEN</span>
                          </button>
                        )}
                        {confirmResetId === book.strategyId ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={resettingId === book.strategyId}
                              onClick={() => void handleConfirmReset(book)}
                              className="px-2 py-1 bg-[#F23645] text-white text-[10px] font-bold"
                            >
                              {resettingId === book.strategyId ? '...' : 'BESTÄTIGEN'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmResetId(null)}
                              className="px-1.5 py-1 bg-[#131924] border border-[#263042] text-[#8B95A5] text-[10px]"
                            >
                              ABBR.
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmResetId(book.strategyId)}
                            title={`Ledger auf $${book.initial_balance.toFixed(2)} zurücksetzen`}
                            className="px-2 py-1 bg-[#0C1017] hover:bg-[#131924] border border-[#263042] text-[#8B95A5] hover:text-[#E6EDF3] text-[10px] flex items-center gap-1"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>RESET</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Metrics Grid */}
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-px bg-[#1B2230] text-[11px] tabular-nums">
                      <div className="bg-[#0C1017] px-2.5 py-1.5">
                        <div className="text-[9px] text-[#8B95A5]">EQUITY (NAV)</div>
                        <div className="font-bold text-[#089981]">{fmtUsd(book.current_value)}</div>
                      </div>
                      <div className="bg-[#0C1017] px-2.5 py-1.5">
                        <div className="text-[9px] text-[#8B95A5]">CASH</div>
                        <div className="font-bold text-[#E6EDF3]">{fmtUsd(book.cash)}</div>
                      </div>
                      <div className="bg-[#0C1017] px-2.5 py-1.5">
                        <div className="text-[9px] text-[#8B95A5]">BASIS</div>
                        <div className="text-[#8B95A5]">{fmtUsd(book.initial_balance)}</div>
                      </div>
                      <div className="bg-[#0C1017] px-2.5 py-1.5">
                        <div className="text-[9px] text-[#8B95A5]">UNREAL. PNL</div>
                        <div
                          className={`font-bold ${
                            book.unrealized_pnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                          }`}
                        >
                          {fmtUsd(book.unrealized_pnl, true)}
                        </div>
                      </div>
                      <div className="bg-[#0C1017] px-2.5 py-1.5">
                        <div className="text-[9px] text-[#8B95A5]">REALIZED PNL</div>
                        <div
                          className={`font-bold ${
                            book.realized_pnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                          }`}
                        >
                          {fmtUsd(book.realized_pnl, true)}
                        </div>
                      </div>
                      <div className="bg-[#0C1017] px-2.5 py-1.5">
                        <div className="text-[9px] text-[#8B95A5]">RENDITE / SLOTS</div>
                        <div className={`font-bold ${isPositive ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                          {book.net_return_pct >= 0 ? '+' : ''}
                          {book.net_return_pct.toFixed(2)}% ·{' '}
                          <span className="text-[#00E5FF]">{book.positions_count}/20</span>
                        </div>
                      </div>
                    </div>

                    {/* Expanded Positions & Ledger History */}
                    {isExpanded && (
                      <div className="p-3 space-y-3 border-t border-[#1B2230] bg-[#07090E]">
                        <div>
                          <div className="text-[10px] font-bold text-[#8B95A5] uppercase mb-1">
                            OFFENE POSITIONEN ({book.positions.length} / 20)
                          </div>
                          {book.positions.length === 0 ? (
                            <div className="text-[10px] text-[#566173] py-1.5 px-2 bg-[#0C1017] border border-[#1B2230]">
                              Keine offenen Positionen in diesem separaten Ledger ({fmtUsd(book.cash)} verfügbar).
                            </div>
                          ) : (
                            <div className="overflow-x-auto border border-[#1B2230]">
                              <table className="w-full text-left border-collapse text-[10px] tabular-nums">
                                <thead className="bg-[#0C1017] text-[#8B95A5] uppercase border-b border-[#1B2230]">
                                  <tr>
                                    <th className="py-1 px-2">PAIR</th>
                                    <th className="py-1 px-2">SIDE</th>
                                    <th className="py-1 px-2 text-right">VOL</th>
                                    <th className="py-1 px-2 text-right">ENTRY → MARKT</th>
                                    <th className="py-1 px-2 text-right">SL / TP</th>
                                    <th className="py-1 px-2 text-right">UNREAL. PNL</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1B2230]/60">
                                  {book.positions.map((pos, i) => {
                                    const brk = book.brackets?.[pos.pair.toUpperCase()];
                                    const posPnl = pos.unrealized_pnl || 0;
                                    return (
                                      <tr key={`${pos.pair}-${i}`}>
                                        <td className="py-1 px-2 font-bold text-[#E6EDF3]">{pos.pair}</td>
                                        <td className="py-1 px-2">
                                          <span
                                            className={`px-1 py-0.2 font-bold ${
                                              pos.type === 'buy'
                                                ? 'bg-[#089981]/15 text-[#089981]'
                                                : 'bg-[#F23645]/15 text-[#F23645]'
                                            }`}
                                          >
                                            {pos.side || (pos.type === 'buy' ? 'LONG' : 'SHORT')}
                                          </span>
                                        </td>
                                        <td className="py-1 px-2 text-right">
                                          {pos.vol} ({fmtUsd(pos.cost)})
                                        </td>
                                        <td className="py-1 px-2 text-right text-[#8B95A5]">
                                          ${pos.entry_price.toFixed(2)} → ${pos.current_price.toFixed(2)}
                                        </td>
                                        <td className="py-1 px-2 text-right text-[#8B95A5]">
                                          {brk
                                            ? `${brk.stopLossPrice.toFixed(2)} / ${brk.takeProfitPrice.toFixed(2)}`
                                            : '—'}
                                        </td>
                                        <td
                                          className={`py-1 px-2 text-right font-bold ${
                                            posPnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                                          }`}
                                        >
                                          {fmtUsd(posPnl, true)} ({pos.unrealized_pnl_pct >= 0 ? '+' : ''}
                                          {pos.unrealized_pnl_pct.toFixed(2)}%)
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                        <div>
                          <div className="text-[10px] font-bold text-[#8B95A5] uppercase mb-1">
                            LETZTE LEDGER-BUCHUNGEN ({book.trades_count} GESAMT)
                          </div>
                          {book.history.length === 0 ? (
                            <div className="text-[10px] text-[#566173] py-1.5 px-2 bg-[#0C1017] border border-[#1B2230]">
                              Noch keine ausgeführten Paper-Trades in diesem Ledger.
                            </div>
                          ) : (
                            <div className="overflow-x-auto border border-[#1B2230] max-h-36 overflow-y-auto">
                              <table className="w-full text-left border-collapse text-[10px] tabular-nums">
                                <thead className="bg-[#0C1017] text-[#8B95A5] uppercase border-b border-[#1B2230]">
                                  <tr>
                                    <th className="py-1 px-2">ZEIT</th>
                                    <th className="py-1 px-2">PAIR</th>
                                    <th className="py-1 px-2">SIDE</th>
                                    <th className="py-1 px-2 text-right">PREIS</th>
                                    <th className="py-1 px-2 text-right">VOLUMEN ($)</th>
                                    <th className="py-1 px-2 text-right">FEE</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1B2230]/60">
                                  {book.history.map((h) => (
                                    <tr key={h.txid}>
                                      <td className="py-1 px-2 text-[#8B95A5]">
                                        {new Date(h.time).toLocaleTimeString('de-DE', {
                                          hour: '2-digit',
                                          minute: '2-digit',
                                          second: '2-digit',
                                        })}
                                      </td>
                                      <td className="py-1 px-2 font-bold text-[#E6EDF3]">{h.pair}</td>
                                      <td
                                        className={`py-1 px-2 font-bold uppercase ${
                                          h.type === 'buy' ? 'text-[#089981]' : 'text-[#F23645]'
                                        }`}
                                      >
                                        {h.type}
                                      </td>
                                      <td className="py-1 px-2 text-right">${h.price.toFixed(2)}</td>
                                      <td className="py-1 px-2 text-right">{fmtUsd(h.cost)}</td>
                                      <td className="py-1 px-2 text-right text-[#8B95A5]">
                                        ${h.fee.toFixed(2)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )
          ) : propLedgers.length === 0 ? (
            <div className="bg-[#07090E] border border-[#1B2230] p-6 text-center space-y-2">
              <div className="text-[#8B95A5] text-xs">
                Aktuell laufen keine separaten Prop-Firm Live-Paper-Challenge Ledgers.
              </div>
              {onOpenPropArena && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPropArena();
                  }}
                  className="px-3 py-1.5 bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B] text-[#F59E0B] text-[10px] font-bold uppercase"
                >
                  PROP-FIRM LIVE-PAPER COCKPIT ÖFFNEN
                </button>
              )}
            </div>
          ) : (
            propLedgers.map((pl) => (
              <div key={pl.id} className="bg-[#07090E] border border-[#1B2230] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[#F59E0B]" />
                    <div>
                      <div className="font-bold text-[#E6EDF3]">
                        {pl.firmName} · {pl.challengeName}
                      </div>
                      <div className="text-[10px] text-[#8B95A5]">
                        {pl.strategyName} ({pl.symbol} · {pl.timeframe}) · Phase {pl.phase === 3 ? 'FUNDED' : pl.phase} · {liveStatusMeta(pl.status).label}
                      </div>
                    </div>
                  </div>
                  {onOpenPropArena && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPropArena();
                      }}
                      className="px-2 py-1 bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B] text-[#F59E0B] text-[10px] font-bold"
                    >
                      IM COCKPIT ÖFFNEN
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-px bg-[#1B2230] text-[11px] tabular-nums">
                  <div className="bg-[#0C1017] px-2.5 py-1.5">
                    <div className="text-[9px] text-[#8B95A5]">EQUITY</div>
                    <div className="font-bold text-[#089981]">{fmtUsd(pl.equityUsd)}</div>
                  </div>
                  <div className="bg-[#0C1017] px-2.5 py-1.5">
                    <div className="text-[9px] text-[#8B95A5]">BALANCE</div>
                    <div className="font-bold text-[#E6EDF3]">{fmtUsd(pl.balanceUsd)}</div>
                  </div>
                  <div className="bg-[#0C1017] px-2.5 py-1.5">
                    <div className="text-[9px] text-[#8B95A5]">ACCOUNT</div>
                    <div className="text-[#8B95A5]">{fmtUsd(pl.accountSizeUsd)}</div>
                  </div>
                  <div className="bg-[#0C1017] px-2.5 py-1.5">
                    <div className="text-[9px] text-[#8B95A5]">UNREAL. PNL</div>
                    <div
                      className={`font-bold ${
                        pl.unrealizedPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {fmtUsd(pl.unrealizedPnlUsd, true)}
                    </div>
                  </div>
                  <div className="bg-[#0C1017] px-2.5 py-1.5">
                    <div className="text-[9px] text-[#8B95A5]">REALIZED PNL</div>
                    <div
                      className={`font-bold ${
                        pl.realizedPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {fmtUsd(pl.realizedPnlUsd, true)}
                    </div>
                  </div>
                  <div className="bg-[#0C1017] px-2.5 py-1.5">
                    <div className="text-[9px] text-[#8B95A5]">OPEN / TRADES</div>
                    <div className="font-bold text-[#00E5FF]">
                      {pl.openPositionsCount} / {pl.tradesCount}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
