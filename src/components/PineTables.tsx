import React from 'react';
import { PineTable } from '../types/terminal';

const SIZES: Record<string, number> = { tiny: 9, small: 10, normal: 12, large: 16, huge: 22, auto: 12 };
const fontSize = (size: string | number) =>
  typeof size === 'number' ? Math.max(7, size + 1) : SIZES[size.replace(/^size[._]/, '')] ?? 12;

/** Pine places tables in a 3 × 3 grid over the chart; the same order is used here. */
const ORDER = ['top_left', 'top_center', 'top_right', 'middle_left', 'middle_center', 'middle_right', 'bottom_left', 'bottom_center', 'bottom_right'];

const PineTableView: React.FC<{ table: PineTable }> = ({ table }) => {
  // Fully transparent spacer rows only keep the cards away from TradingView's own controls
  const rows = Array.from({ length: table.rows }, (_, row) => table.cells.filter((c) => c.row === row)).filter((cells) =>
    cells.some((c) => c.text.trim() || (c.bgcolor && !/^#.{6}00$/.test(c.bgcolor)))
  );
  return (
    <table
      className="w-full table-fixed border-collapse font-mono"
      style={{
        backgroundColor: table.bgcolor || undefined,
        border: table.frameWidth && table.frameColor ? `${table.frameWidth}px solid ${table.frameColor}` : undefined,
      }}
    >
      <tbody>
        {rows.map((cells) => (
          <tr key={cells[0].row}>
            {cells.map((c) => (
              <td
                key={c.column}
                colSpan={c.colspan}
                rowSpan={c.rowspan}
                style={{
                  color: c.color || undefined,
                  backgroundColor: c.bgcolor || undefined,
                  textAlign: c.align.replace(/^(text\.)?(align_)?/, '') as React.CSSProperties['textAlign'],
                  fontSize: fontSize(c.size),
                  fontWeight: c.bold ? 700 : 400,
                  height: c.height ? Math.round(c.height * 9) : 22,
                  border: table.borderWidth && table.borderColor ? `${table.borderWidth}px solid ${table.borderColor}` : undefined,
                }}
                className="px-0.5 leading-tight whitespace-nowrap overflow-hidden text-ellipsis"
                title={c.text.trim() || undefined}
              >
                {c.text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

/** The tables a Pine script draws, with its own texts and colors. Small status tables come first. */
export const PineTables: React.FC<{ tables: PineTable[] }> = ({ tables }) => {
  const sorted = [...tables].sort((a, b) => ORDER.indexOf(a.position) - ORDER.indexOf(b.position));
  const small = sorted.filter((t) => t.columns <= 4);
  const cards = sorted.filter((t) => t.columns > 4);
  return (
    <div className="space-y-3">
      {small.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {small.map((t, i) => <PineTableView key={i} table={t} />)}
        </div>
      )}
      <div className="grid gap-3 items-start lg:grid-cols-2 xl:grid-cols-3">
        {cards.map((t, i) => <PineTableView key={i} table={t} />)}
      </div>
    </div>
  );
};
