import React, { useEffect, useRef, useState } from 'react';
import { GripHorizontal, X } from 'lucide-react';
import type { BacktestTrade } from '../../types/terminal';

interface FloatingTradeDetailWindowProps {
  trade: BacktestTrade;
  plotW: number;
  plotH: number;
  onClose: () => void;
}

const WINDOW_WIDTH = 224;
const WINDOW_MIN_HEIGHT = 104;
const MARGIN = 8;

function clampPos(x: number, y: number, plotW: number, plotH: number) {
  const maxX = Math.max(MARGIN, plotW - WINDOW_WIDTH - MARGIN);
  const maxY = Math.max(MARGIN, plotH - WINDOW_MIN_HEIGHT - MARGIN);
  return {
    x: Math.round(Math.max(MARGIN, Math.min(maxX, x))),
    y: Math.round(Math.max(MARGIN, Math.min(maxY, y))),
  };
}

function formatSignedPnlUsd(pnlUsd: number): string {
  const abs = Math.abs(pnlUsd);
  const sign = pnlUsd >= 0 ? '+' : '-';
  return `${sign}$${abs.toFixed(2)}`;
}

export const FloatingTradeDetailWindow: React.FC<FloatingTradeDetailWindowProps> = React.memo(
  ({ trade, plotW, plotH, onClose }) => {
    const [pos, setPos] = useState<{ x: number; y: number }>(() =>
      clampPos(14, 52, plotW, plotH)
    );
    const [isDragging, setIsDragging] = useState(false);
    const dragOffsetRef = useRef<{ dx: number; dy: number } | null>(null);
    const posRef = useRef(pos);
    posRef.current = pos;

    // Keep window inside chart bounds whenever the chart resizes
    useEffect(() => {
      setPos((prev) => {
        const next = clampPos(prev.x, prev.y, plotW, plotH);
        if (next.x === prev.x && next.y === prev.y) return prev;
        return next;
      });
    }, [plotW, plotH]);

    // Allow closing with Escape key
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          onClose();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    // Global pointer tracking while dragging the floating window
    useEffect(() => {
      if (!isDragging) return;
      const handlePointerMove = (e: PointerEvent) => {
        const offset = dragOffsetRef.current;
        if (!offset) return;
        setPos(clampPos(e.clientX - offset.dx, e.clientY - offset.dy, plotW, plotH));
      };
      const handlePointerUp = () => {
        dragOffsetRef.current = null;
        setIsDragging(false);
      };
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerUp);
      return () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);
      };
    }, [isDragging, plotW, plotH]);

    const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement | null)?.closest('button')) return;
      e.stopPropagation();
      e.preventDefault();
      dragOffsetRef.current = {
        dx: e.clientX - posRef.current.x,
        dy: e.clientY - posRef.current.y,
      };
      setIsDragging(true);
    };

    const isLong = trade.side === 'LONG';
    const isWin = trade.netPnlUsd >= 0;

    return (
      <div
        data-chart-floating="true"
        role="dialog"
        aria-label={`Trade #${trade.tradeNumber} Details`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        className="absolute z-40 pointer-events-auto bg-[#0C1017]/95 border border-[#263042] shadow-2xl font-mono text-[#E6EDF3] select-none"
        style={{
          width: WINDOW_WIDTH,
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
          top: 0,
          left: 0,
        }}
      >
        {/* Draggable Header */}
        <div
          onPointerDown={handleHeaderPointerDown}
          title="Ziehen zum Verschieben"
          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-[#1B2230] bg-[#07090E]/90 ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <GripHorizontal className="w-3 h-3 text-[#64748B] shrink-0" />
            <span className="text-[10px] font-bold tracking-wide text-[#F59E0B] tabular-nums truncate">
              TRADE #{trade.tradeNumber}
            </span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Trade-Fenster schließen"
            className="p-0.5 text-[#8B95A5] hover:text-[#E6EDF3] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Minimal Content: Trade-ID, Direction, Net PnL */}
        <div className="px-2.5 py-2 space-y-1.5 text-[11px] tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9.5px] uppercase tracking-wider text-[#8B95A5]">Trade-ID</span>
            <span
              className="text-[10.5px] font-semibold text-[#E6EDF3] truncate select-text"
              title={trade.id}
            >
              {trade.id}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[9.5px] uppercase tracking-wider text-[#8B95A5]">Richtung</span>
            <span
              className={`px-1.5 py-0.5 text-[9.5px] font-bold border leading-none ${
                isLong
                  ? 'bg-[#089981]/15 border-[#089981]/60 text-[#089981]'
                  : 'bg-[#F23645]/15 border-[#F23645]/60 text-[#F23645]'
              }`}
            >
              {trade.side}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#1B2230]">
            <span className="text-[9.5px] uppercase tracking-wider text-[#8B95A5]">Netto-PnL</span>
            <span
              className={`text-[12.5px] font-bold ${
                isWin ? 'text-[#10B981]' : 'text-[#F23645]'
              }`}
            >
              {formatSignedPnlUsd(trade.netPnlUsd)}
            </span>
          </div>
        </div>
      </div>
    );
  }
);
