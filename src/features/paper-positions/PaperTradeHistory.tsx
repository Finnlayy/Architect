import React from 'react';
import type { ClosedPaperTradeDto } from '../../services/krakenCliProxyRegistry';

interface PaperTradeHistoryProps {
  trades: readonly ClosedPaperTradeDto[];
  formatPrice: (value: number) => string;
  onSelectPair: (pair: string) => void;
}

const when = (ms?: number) =>
  ms
    ? new Date(ms).toLocaleString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '–';

/** Closed paper trades of all books, newest first. */
export const PaperTradeHistory: React.FC<PaperTradeHistoryProps> = ({
  trades,
  formatPrice,
  onSelectPair,
}) => {
  if (trades.length === 0) {
    return (
      <div className="p-6 text-center text-xs text-[#8B95A5]">
        Noch keine abgeschlossenen Papier-Trades für den aktuellen Filter.
      </div>
    );
  }
  return (
    <table
      data-testid="paper-trade-history"
      className="w-full text-left border-collapse font-mono tabular-nums text-[11px]"
    >
      <thead className="sticky top-0 bg-[#07090E] border-b border-[#1B2230] text-[9px] text-[#8B95A5] uppercase">
        <tr>
          <th className="py-1 px-2">Pair</th>
          <th className="py-1 px-1.5">Side</th>
          <th className="py-1 px-2">Entry Zeit / Preis</th>
          <th className="py-1 px-2">Exit Zeit / Preis</th>
          <th className="py-1 px-1.5 text-right">Menge</th>
          <th className="py-1 px-1.5">Strategie</th>
          <th className="py-1 px-1.5 text-center">Exit-Grund</th>
          <th className="py-1 px-2 text-right">PnL ($ / %)</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[#1B2230]/50">
        {trades.map((t) => {
          const isWin = t.closed.realized_pnl >= 0;
          return (
            <tr key={`${t.strategyId}|${t.txid}`} className="hover:bg-[#131924]">
              <td className="py-1 px-2">
                <button
                  type="button"
                  onClick={() => onSelectPair(t.pair)}
                  className="font-bold text-[#00E5FF] hover:underline"
                >
                  {t.pair}
                </button>
              </td>
              <td className="py-1 px-1.5">
                <span
                  className={`px-1.5 text-[9px] font-bold border ${
                    t.closed.side === 'LONG'
                      ? 'bg-[#089981]/15 border-[#089981]/50 text-[#089981]'
                      : 'bg-[#F23645]/15 border-[#F23645]/50 text-[#F23645]'
                  }`}
                >
                  {t.closed.side}
                  {(t.leverage ?? 1) > 1 ? ` ${t.leverage}x` : ''}
                </span>
              </td>
              <td className="py-1 px-2 text-[#E6EDF3]">
                ${formatPrice(t.closed.entry_price)}{' '}
                <span className="text-[9px] text-[#8B95A5]">({when(t.closed.opened_at)})</span>
              </td>
              <td className="py-1 px-2 text-[#E6EDF3]">
                ${formatPrice(t.price)}{' '}
                <span className="text-[9px] text-[#8B95A5]">({when(t.time)})</span>
              </td>
              <td className="py-1 px-1.5 text-right text-[#8B95A5]">
                {Number(t.vol.toPrecision(6))}
              </td>
              <td
                className="py-1 px-1.5 text-[9px] text-[#8B95A5] max-w-40 truncate"
                title={t.strategyName}
              >
                {t.strategyName}
              </td>
              <td className="py-1 px-1.5 text-center">
                <span className="px-1 text-[9px] bg-[#07090E] border border-[#263042] text-[#E6EDF3]">
                  {t.closed.reason}
                </span>
              </td>
              <td
                className={`py-1 px-2 text-right font-bold ${isWin ? 'text-[#089981]' : 'text-[#F23645]'}`}
              >
                {isWin ? '+' : '-'}${Math.abs(t.closed.realized_pnl).toFixed(2)} (
                {t.closed.realized_pnl_pct.toFixed(2)}%)
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};
