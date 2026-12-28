import type { PineInputMeta, PineInputValue } from '../types/terminal';

export interface PineParamRange { id: string; min: number; max: number; step: number }

/** Inputs of a script that can be varied. */
export const optimizableInputs = (inputs: PineInputMeta[]) =>
  inputs.filter((m) => typeof m.defval === 'number' && !m.options?.length);

/** Decimal places of a number, also for 1e-7. */
const decimals = (v: number) => {
  const [mantissa, exponent] = String(v).split('e');
  return Math.min(100, Math.max(0, (mantissa.split('.')[1] || '').length - Number(exponent || 0)));
};

/** One range as count and value by index, so a huge range costs no memory. Counted in steps, so 0.1 + 0.2 does not drift. */
function rangeAxis({ min, max, step }: PineParamRange) {
  if (![min, max, step].every(Number.isFinite) || step <= 0 || max < min) throw new Error('Ungültiger Bereich.');
  const digits = Math.max(decimals(min), decimals(step));
  return {
    count: Math.floor(((max - min) / step) * (1 + 1e-12) + 1e-9) + 1,
    at: (i: number) => Number((min + i * step).toFixed(digits)),
  };
}

export function rangeValues(range: PineParamRange): number[] {
  const { count, at } = rangeAxis(range);
  return Array.from({ length: count }, (_, i) => at(i));
}

/**
 * Variants to test, the current inputs always first. If the full grid is larger than maxRuns, variants are
 * picked evenly from it, so the same ranges always give the same variants.
 */
export function buildVariants(
  base: Record<string, PineInputValue>,
  ranges: PineParamRange[],
  maxRuns: number
): Record<string, PineInputValue>[] {
  const axes = ranges.map((r) => ({ id: r.id, ...rangeAxis(r) }));
  const total = axes.reduce((n, a) => n * a.count, 1);
  if (!Number.isFinite(total)) throw new Error('Zu viele Kombinationen, bitte weniger Eingaben oder größere Schritte wählen.');
  const wanted = Math.min(total, Math.max(1, maxRuns - 1));
  const out: Record<string, PineInputValue>[] = [{ ...base }];
  for (let k = 0; k < wanted; k++) {
    let index = wanted === 1 ? 0 : Math.round((k * (total - 1)) / (wanted - 1));
    const variant = { ...base };
    for (const a of axes) {
      variant[a.id] = a.at(index % a.count);
      index = Math.floor(index / a.count);
    }
    out.push(variant);
  }
  const seen = new Set<string>();
  return out.filter((v) => {
    const key = JSON.stringify(Object.entries(v).sort());
    return seen.has(key) ? false : (seen.add(key), true);
  });
}
