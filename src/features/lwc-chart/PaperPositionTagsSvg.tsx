import React from 'react';
import type { ChartOpenPaperPositionLike } from './LwcThreePaneTerminal';

interface PaperPositionTagsSvgProps {
  positions: readonly ChartOpenPaperPositionLike[];
  plotW: number;
  plotH: number;
  formatPrice: (price: number) => string;
  yForPrice: (price: number) => number;
}

const TAG_H = 18;
const CHAR_W = 6.7;

const usd = (value: number) => `${value >= 0 ? '+' : '-'}$${Math.abs(value).toFixed(2)}`;

/**
 * Labels for open paper trades on the price chart: direction, entry and result, stop and target with
 * what they would bring. A level outside the visible prices is kept at the edge with an arrow.
 */
export const PaperPositionTagsSvg: React.FC<PaperPositionTagsSvgProps> = ({
  positions,
  plotW,
  plotH,
  formatPrice,
  yForPrice,
}) => {
  const taken: number[] = [];
  const tags = positions.flatMap((pos, index) => {
    const direction = pos.side === 'LONG' ? 1 : -1;
    const resultAt = (price: number) => usd((price - pos.entryPrice) * pos.qty * direction);
    return [
      {
        key: `${index}-entry`,
        price: pos.entryPrice,
        color: direction > 0 ? '#10B981' : '#F23645',
        solid: true,
        text: `${pos.side} ${formatPrice(pos.entryPrice)} · ${usd(pos.unrealizedPnl)}`,
      },
      {
        key: `${index}-sl`,
        price: pos.stopLossPrice,
        color: '#F23645',
        solid: false,
        text: `${pos.isBreakEven ? 'STOP (BE)' : 'STOP'} ${formatPrice(pos.stopLossPrice)} · ${resultAt(pos.stopLossPrice)}`,
      },
      {
        key: `${index}-tp`,
        price: pos.takeProfitPrice,
        color: '#10B981',
        solid: false,
        text: `ZIEL ${formatPrice(pos.takeProfitPrice)} · ${resultAt(pos.takeProfitPrice)}`,
      },
    ];
  });

  return (
    <g data-testid="paper-position-tags" fontFamily="JetBrains Mono, monospace" fontSize={11}>
      {tags.map((tag) => {
        if (!(tag.price > 0)) return null;
        const rawY = yForPrice(tag.price);
        if (rawY === -9999) return null;
        const arrow = rawY < 0 ? '↑ ' : rawY > plotH ? '↓ ' : '';
        let y = Math.max(TAG_H / 2 + 34, Math.min(plotH - TAG_H / 2 - 4, rawY));
        const step = y > plotH / 2 ? -(TAG_H + 2) : TAG_H + 2;
        while (taken.some((t) => Math.abs(t - y) < TAG_H + 1)) y += step;
        taken.push(y);
        const text = arrow + tag.text;
        const width = text.length * CHAR_W + 14;
        // Left of the middle: clear of the forecast card on the left and the Live-Anker on the right
        const x = Math.max(4, Math.min(plotW - width - 4, plotW * 0.34));
        return (
          <g key={tag.key}>
            <rect
              x={x}
              y={y - TAG_H / 2}
              width={width}
              height={TAG_H}
              fill={tag.solid ? tag.color : '#07090E'}
              stroke={tag.color}
            />
            <text x={x + 7} y={y + 4} fill={tag.solid ? '#FFFFFF' : tag.color} fontWeight={700}>
              {text}
            </text>
          </g>
        );
      })}
    </g>
  );
};
