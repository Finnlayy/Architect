import type { PineInputMeta, PineInputValue } from '../types/terminal';

export interface PineParamRange { id: string; min: number; max: number; step: number }

/** Inputs of a script that can be varied. */
export const optimizableInputs = (inputs: PineInputMeta[]) =>
  inputs.filter((m) => typeof m.defval === 'number' && !m.options?.length);

/** Values of one range. Counted in steps, so 0.1 + 0.2 does not drift. */
export function rangeValues({ min, max, step }: PineParamRange): number[] {
  if (![min, max, step].every(Number.isFinite) || step <= 0 || max < min) throw new Error('Ungültiger Bereich.');
  const digits = Math.max(0, ...[min, step].map((v) => (String(v).split('.')[1] || '').length));
  const count = Math.floor((max - min) / step + 1e-9) + 1;
  return Array.from({ length: count }, (_, i) => Number((min + i * step).toFixed(digits)));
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
  const axes = ranges.map((r) => ({ id: r.id, values: rangeValues(r) }));
  const total = axes.reduce((n, a) => n * a.values.length, 1);
  const wanted = Math.min(total, Math.max(1, maxRuns - 1));
  const out: Record<string, PineInputValue>[] = [{ ...base }];
  for (let k = 0; k < wanted; k++) {
    let index = wanted === 1 ? 0 : Math.round((k * (total - 1)) / (wanted - 1));
    const variant = { ...base };
    for (const a of axes) {
      variant[a.id] = a.values[index % a.values.length];
      index = Math.floor(index / a.values.length);
    }
    out.push(variant);
  }
  const seen = new Set<string>();
  return out.filter((v) => {
    const key = JSON.stringify(Object.entries(v).sort());
    return seen.has(key) ? false : (seen.add(key), true);
  });
}
