/**
 * Exact decimal-string arithmetic backed by BigInt.
 * Prevents IEEE-754 floating-point drift in Pionex balances, fees, and CSV ledger sums.
 */

export interface ParsedDecimal {
  readonly sign: 1 | -1;
  readonly digits: bigint;
  readonly scale: number;
}

const DECIMAL_RE = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;

export function parseDecimalStrict(raw: string | number | null | undefined): ParsedDecimal {
  if (raw === null || raw === undefined) {
    throw new Error('Dezimalwert fehlt.');
  }
  const text = String(raw).trim().replace(/,/g, '');
  if (!text) {
    throw new Error('Leerer Dezimalwert.');
  }
  const match = DECIMAL_RE.exec(text);
  if (!match) {
    throw new Error(`Ungültiger Dezimalwert: "${String(raw)}"`);
  }
  const sign: 1 | -1 = match[1] === '-' ? -1 : 1;
  const intPart = match[2] ?? '0';
  const fracPart = match[3] ?? match[4] ?? '';
  const exp = match[5] ? Number.parseInt(match[5], 10) : 0;
  if (!Number.isFinite(exp) || Math.abs(exp) > 30) {
    throw new Error(`Exponent außerhalb des erlaubten Bereichs: "${String(raw)}"`);
  }

  let scale = fracPart.length - exp;
  let combined = `${intPart}${fracPart}`;
  if (scale < 0) {
    combined = `${combined}${'0'.repeat(-scale)}`;
    scale = 0;
  }
  const digits = BigInt(combined || '0');
  if (digits === 0n) {
    return { sign: 1, digits: 0n, scale: 0 };
  }
  return normalizeDecimal({ sign, digits, scale });
}

export function tryParseDecimal(raw: string | number | null | undefined): ParsedDecimal | null {
  try {
    return parseDecimalStrict(raw);
  } catch {
    return null;
  }
}

function normalizeDecimal(value: ParsedDecimal): ParsedDecimal {
  if (value.digits === 0n) {
    return { sign: 1, digits: 0n, scale: 0 };
  }
  let digits = value.digits;
  let scale = value.scale;
  while (scale > 0 && digits % 10n === 0n) {
    digits /= 10n;
    scale -= 1;
  }
  return { sign: value.sign, digits, scale };
}

export function decimalToString(value: ParsedDecimal): string {
  const norm = normalizeDecimal(value);
  if (norm.digits === 0n) return '0';
  const prefix = norm.sign < 0 ? '-' : '';
  const raw = norm.digits.toString();
  if (norm.scale === 0) return `${prefix}${raw}`;
  if (raw.length <= norm.scale) {
    const padded = '0'.repeat(norm.scale - raw.length) + raw;
    return `${prefix}0.${padded}`;
  }
  const splitIdx = raw.length - norm.scale;
  return `${prefix}${raw.slice(0, splitIdx)}.${raw.slice(splitIdx)}`;
}

export function normalizeDecimalString(raw: string | number): string {
  return decimalToString(parseDecimalStrict(raw));
}

function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

function alignScales(a: ParsedDecimal, b: ParsedDecimal): {
  aSigned: bigint;
  bSigned: bigint;
  scale: number;
} {
  const scale = Math.max(a.scale, b.scale);
  const aScaled = a.digits * pow10(scale - a.scale);
  const bScaled = b.digits * pow10(scale - b.scale);
  return {
    aSigned: a.sign < 0 ? -aScaled : aScaled,
    bSigned: b.sign < 0 ? -bScaled : bScaled,
    scale,
  };
}

export function addDecimal(aRaw: string, bRaw: string): string {
  const a = parseDecimalStrict(aRaw);
  const b = parseDecimalStrict(bRaw);
  const { aSigned, bSigned, scale } = alignScales(a, b);
  const sum = aSigned + bSigned;
  if (sum === 0n) return '0';
  const sign: 1 | -1 = sum < 0n ? -1 : 1;
  return decimalToString({ sign, digits: sum < 0n ? -sum : sum, scale });
}

export function subDecimal(aRaw: string, bRaw: string): string {
  const a = parseDecimalStrict(aRaw);
  const b = parseDecimalStrict(bRaw);
  const { aSigned, bSigned, scale } = alignScales(a, b);
  const diff = aSigned - bSigned;
  if (diff === 0n) return '0';
  const sign: 1 | -1 = diff < 0n ? -1 : 1;
  return decimalToString({ sign, digits: diff < 0n ? -diff : diff, scale });
}

export function negateDecimal(raw: string): string {
  const d = parseDecimalStrict(raw);
  if (d.digits === 0n) return '0';
  return decimalToString({ sign: d.sign < 0 ? 1 : -1, digits: d.digits, scale: d.scale });
}

export function absDecimal(raw: string): string {
  const d = parseDecimalStrict(raw);
  return decimalToString({ sign: 1, digits: d.digits, scale: d.scale });
}

export function compareDecimal(aRaw: string, bRaw: string): -1 | 0 | 1 {
  const a = parseDecimalStrict(aRaw);
  const b = parseDecimalStrict(bRaw);
  const { aSigned, bSigned } = alignScales(a, b);
  if (aSigned < bSigned) return -1;
  if (aSigned > bSigned) return 1;
  return 0;
}

export function isZeroDecimal(raw: string): boolean {
  const d = parseDecimalStrict(raw);
  return d.digits === 0n;
}

export function sumDecimalStrings(values: readonly string[]): string {
  let acc = '0';
  for (const v of values) {
    acc = addDecimal(acc, v);
  }
  return acc;
}

export function decimalToSafeNumber(raw: string): number {
  const normalized = normalizeDecimalString(raw);
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}
