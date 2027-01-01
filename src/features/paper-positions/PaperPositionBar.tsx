import React, { useEffect, useState } from 'react';
import type {
  OpenPaperPositionDto,
  PaperBookBracketDto,
} from '../../services/krakenCliProxyRegistry';

export type PositionAction = 'close' | 'half' | 'reverse';

interface PaperPositionBarProps {
  positions: readonly OpenPaperPositionDto[];
  busy: boolean;
  formatPrice: (value: number) => string;
  resolveBracket: (pos: OpenPaperPositionDto) => PaperBookBracketDto | null;
  onAction: (pos: OpenPaperPositionDto, action: PositionAction) => void;
  onSetStop: (pos: OpenPaperPositionDto, kind: 'SL' | 'TP', price: number) => void;
  onBreakEven: (pos: OpenPaperPositionDto) => void;
  onCancelOrder: (pos: OpenPaperPositionDto, orderId: string) => void;
  onSelectPair: (pair: string) => void;
}

const PriceField: React.FC<{
  label: string;
  value: number;
  color: string;
  onCommit: (price: number) => void;
}> = ({ label, value, color, onCommit }) => {
  const [draft, setDraft] = useState(String(value || ''));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(String(value || ''));
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const next = Number(draft.replace(',', '.'));
    if (Number.isFinite(next) && next > 0 && next !== value) onCommit(next);
    else setDraft(String(value || ''));
  };

  return (
    <label className="inline-flex items-center gap-1" style={{ color }}>
      <span className="text-[9px]">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label === 'SL' ? 'Stop-Loss' : 'Take-Profit'}
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="w-20 bg-[#0C1017] border border-[#1B2230] focus:border-[#00E5FF] px-1 py-0.5 text-right text-[10px] focus:outline-none"
      />
    </label>
  );
};

/** All open paper positions, right below the chart. Sticks to the bottom edge when the window is too low for the chart. */
export const PaperPositionBar: React.FC<PaperPositionBarProps> = ({
  positions,
  busy,
  formatPrice,
  resolveBracket,
  onAction,
  onSetStop,
  onBreakEven,
  onCancelOrder,
  onSelectPair,
}) => {
  if (positions.length === 0) return null;
  const total = positions.reduce((sum, p) => sum + p.unrealized_pnl, 0);
  const button =
    'px-1.5 py-0.5 border text-[9px] font-bold uppercase whitespace-nowrap disabled:opacity-40';

  return (
    <div
      data-testid="paper-position-bar"
      className="sticky bottom-0 z-40 shrink-0 border-t border-[#1B2230] bg-[#07090E] font-mono tabular-nums"
    >
      <div className="flex items-center justify-between px-2.5 py-1 text-[10px] font-bold border-b border-[#1B2230]">
        <span className="text-[#E6EDF3] uppercase">Offene Positionen ({positions.length})</span>
        <span className={total >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
          {total >= 0 ? '+' : '-'}${Math.abs(total).toFixed(2)}
        </span>
      </div>
      <div className="max-h-36 overflow-auto">
        <table className="w-full text-left border-collapse text-[11px]">
          <tbody className="divide-y divide-[#1B2230]/50">
            {positions.map((pos) => {
              const isLong = pos.side === 'LONG';
              const inProfit = pos.unrealized_pnl > 0;
              const byScript = Boolean(pos.txid?.startsWith('PINE-'));
              const bracket = byScript ? null : resolveBracket(pos);
              return (
                <React.Fragment key={`${pos.strategyId}|${pos.pair}|${pos.side}`}>
                <tr
                  data-testid="paper-position-row"
                  className="hover:bg-[#111722]"
                >
                  <td className="py-1 px-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSelectPair(pos.pair)}
                      className="font-bold text-[#00E5FF] hover:underline"
                    >
                      {pos.pair}
                    </button>{' '}
                    <span
                      className={`px-1 text-[9px] font-bold border ${
                        isLong
                          ? 'border-[#089981]/50 bg-[#089981]/15 text-[#089981]'
                          : 'border-[#F23645]/50 bg-[#F23645]/15 text-[#F23645]'
                      }`}
                    >
                      {pos.side}
                      {(pos.leverage ?? 1) > 1 ? ` ${pos.leverage}x` : ''}
                    </span>
                  </td>
                  <td
                    className="py-1 px-1.5 text-[9px] text-[#8B95A5] max-w-40 truncate"
                    title={pos.strategyName}
                  >
                    {pos.strategyName}
                  </td>
                  <td className="py-1 px-1.5 text-right whitespace-nowrap text-[#E6EDF3]">
                    {Number(pos.vol.toPrecision(6))}{' '}
                    <span className="text-[9px] text-[#8B95A5]">(${pos.cost.toFixed(2)})</span>
                  </td>
                  <td className="py-1 px-1.5 text-right whitespace-nowrap text-[#E6EDF3]">
                    ${formatPrice(pos.entry_price)}
                    <span className="text-[#8B95A5]"> → ${formatPrice(pos.current_price)}</span>
                  </td>
                  <td
                    className={`py-1 px-1.5 text-right font-bold whitespace-nowrap ${
                      pos.unrealized_pnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                    }`}
                  >
                    {pos.unrealized_pnl >= 0 ? '+' : '-'}${Math.abs(pos.unrealized_pnl).toFixed(2)} (
                    {pos.unrealized_pnl_pct.toFixed(2)}%)
                  </td>
                  {byScript ? (
                    <td colSpan={2} className="py-1 px-2.5 text-right text-[10px] text-[#8B95A5]">
                      Das Pine-Skript führt diese Position
                    </td>
                  ) : (
                    <>
                      <td className="py-1 px-1.5 text-right whitespace-nowrap space-x-2">
                        <PriceField
                          label="SL"
                          color="#F59E0B"
                          value={bracket?.stopLossPrice || 0}
                          onCommit={(price) => onSetStop(pos, 'SL', price)}
                        />
                        <PriceField
                          label="TP"
                          color="#089981"
                          value={bracket?.takeProfitPrice || 0}
                          onCommit={(price) => onSetStop(pos, 'TP', price)}
                        />
                      </td>
                      <td className="py-1 px-2.5">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={!inProfit || bracket?.isBreakEven}
                            onClick={() => onBreakEven(pos)}
                            title={
                              inProfit
                                ? 'Stop-Loss auf den Einstiegskurs nachziehen'
                                : 'Erst möglich, wenn die Position im Gewinn ist'
                            }
                            className={`${button} border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]`}
                          >
                            {bracket?.isBreakEven ? 'BE aktiv' : 'SL → BE'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onAction(pos, 'half')}
                            title="Die Hälfte der Position schließen"
                            className={`${button} border-[#263042] text-[#E6EDF3]`}
                          >
                            50 %
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onAction(pos, 'reverse')}
                            title={`Schließen und mit gleichem Einsatz ${isLong ? 'SHORT' : 'LONG'} eröffnen`}
                            className={`${button} border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]`}
                          >
                            Drehen
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onAction(pos, 'close')}
                            className={`${button} border-[#F23645]/60 bg-[#F23645]/20 text-[#F23645]`}
                          >
                            Schließen
                          </button>
                        </div>
                      </td>
                    </>
                  )}
                </tr>
                {pos.orders.length > 0 && (
                  <tr data-testid="paper-position-orders">
                    <td colSpan={7} className="px-2.5 pb-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="text-[#8B95A5]">Wartet:</span>
                        {pos.orders.map((o) => (
                          <span
                            key={o.id}
                            className={`inline-flex items-center gap-1.5 px-1.5 border ${
                              o.problem
                                ? 'border-[#F23645]/60 text-[#F23645]'
                                : o.action === 'increase'
                                  ? 'border-[#00E5FF]/50 text-[#00E5FF]'
                                  : 'border-[#F59E0B]/50 text-[#F59E0B]'
                            }`}
                          >
                            {o.action === 'increase' ? 'Vergrößern +' : 'Reduzieren -'}
                            {Number(o.vol.toPrecision(6))} (${(o.vol * o.price).toFixed(2)}) @ $
                            {formatPrice(o.price)}
                            {o.problem && ` · nicht ausgeführt: ${o.problem}`}
                            <button
                              type="button"
                              aria-label="Wartende Order löschen"
                              title="Wartende Order löschen"
                              onClick={() => onCancelOrder(pos, o.id)}
                              className="text-[#8B95A5] hover:text-[#E6EDF3]"
                            >
                              ✕
                            </button>
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
