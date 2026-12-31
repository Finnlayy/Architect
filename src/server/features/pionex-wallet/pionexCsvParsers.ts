import {
  type PionexCsvFamily,
  type WalletLedgerEvent,
  type WalletLedgerEventType,
} from '../../../types/pionexWallet';
import {
  absDecimal,
  negateDecimal,
  normalizeDecimalString,
  tryParseDecimal,
} from './decimalMath';
import { neutralizeCsvFormulaText, sha256Hex } from './csvZipSecurity';

export interface ParsedFamilyRowResult {
  event: WalletLedgerEvent | null;
  error?: string;
}

const FILENAME_FAMILY_MAP: Array<[RegExp, PionexCsvFamily]> = [
  [/(^|\/)raw-trading-details\.csv$/i, 'raw-trading-details'],
  [/(^|\/)trading\.csv$/i, 'trading'],
  [/(^|\/)deposit-withdraw\.csv$/i, 'deposit-withdraw'],
  [/(^|\/)dust-collector\.csv$/i, 'dust-collector'],
  [/(^|\/)staking\.csv$/i, 'staking'],
  [/(^|\/)structured-products\.csv$/i, 'structured-products'],
  [/(^|\/)position_futures\.csv$/i, 'position_futures'],
  [/(^|\/)others\.csv$/i, 'others'],
  [/(^|\/)for-cointracker\.csv$/i, 'for-cointracker'],
  [/(^|\/)for-cointracking\.csv$/i, 'for-cointracking'],
];

export const TRADE_SOURCE_FAMILIES: readonly PionexCsvFamily[] = [
  'trading',
  'raw-trading-details',
  'for-cointracker',
  'for-cointracking',
];

export function detectPionexCsvFamily(
  fileName: string,
  headers: readonly string[]
): PionexCsvFamily | 'UNKNOWN' {
  for (const [pattern, family] of FILENAME_FAMILY_MAP) {
    if (pattern.test(fileName.trim())) {
      return family;
    }
  }
  const lower = new Set(headers.map((h) => h.trim().toLowerCase()));
  if (lower.has('received quantity') && lower.has('sent quantity')) return 'for-cointracker';
  if (lower.has('buy amount') && lower.has('sell amount')) return 'for-cointracking';
  if (lower.has('position_id') || (lower.has('symbol') && lower.has('realized_pnl'))) {
    return 'position_futures';
  }
  if (lower.has('tx_id') && (lower.has('deposit') || lower.has('withdraw') || lower.has('direction'))) {
    return 'deposit-withdraw';
  }
  if (lower.has('dust') || lower.has('converted_amount')) return 'dust-collector';
  if (lower.has('staking') || lower.has('apy') || lower.has('reward')) return 'staking';
  if (lower.has('product_type') || lower.has('settlement_price')) return 'structured-products';
  if (lower.has('fill_id') || lower.has('trade_id')) return 'raw-trading-details';
  if (lower.has('side') && (lower.has('pair') || lower.has('symbol'))) return 'trading';
  return 'UNKNOWN';
}

export function parseUtcTimestampIso(raw: string | undefined): string | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;

  // Unix epoch ms or s
  if (/^\d{10,13}$/.test(text)) {
    const num = Number(text);
    const ms = text.length === 10 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }

  // CoinTracker MM/DD/YYYY HH:mm:ss
  const usMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (usMatch) {
    const [, mm, dd, yyyy, hh = '00', min = '00', ss = '00'] = usMatch;
    const iso = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${min}:${ss}.000Z`;
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }

  // ISO / YYYY-MM-DD HH:mm:ss (treat without tz suffix as UTC)
  let normalized = text.replace(' ', 'T').replace(/\s+UTC$/i, 'Z');
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized)) {
    normalized += 'Z';
  }
  const d = new Date(normalized);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function getField(row: Record<string, string>, candidates: readonly string[]): string {
  const entries = Object.entries(row);
  for (const key of candidates) {
    if (row[key] !== undefined && row[key] !== '') return row[key];
    const lowerKey = key.toLowerCase();
    const match = entries.find(([k]) => k.toLowerCase() === lowerKey);
    if (match && match[1] !== '') return match[1];
  }
  return '';
}

function cleanSymbol(raw: string): string {
  return neutralizeCsvFormulaText(raw).toUpperCase();
}

function parseOptionalDecimal(raw: string): string | null {
  if (!raw || !raw.trim()) return null;
  const parsed = tryParseDecimal(raw);
  return parsed ? normalizeDecimalString(raw) : null;
}

export function parsePionexFamilyRow(args: {
  family: PionexCsvFamily;
  fileName: string;
  rowIndex: number;
  row: Record<string, string>;
  ownerId: string;
  batchId: string;
}): ParsedFamilyRowResult {
  const { family, fileName, rowIndex, row, ownerId, batchId } = args;

  const tsRaw = getField(row, [
    'timestamp',
    'time',
    'date',
    'datetime',
    'created_at',
    'created_time',
    'timestamp_utc',
    'Date',
    'Time',
  ]);
  const timestampUtc = parseUtcTimestampIso(tsRaw);
  if (!timestampUtc) {
    return {
      event: null,
      error: `${fileName} Zeile ${rowIndex}: Ungültiger Zeitstempel "${tsRaw}".`,
    };
  }

  const taxIdRaw = getField(row, ['tax_id', 'taxId']);
  const verifiedExternalIdRaw = getField(row, [
    'fill_id',
    'trade_id',
    'tx_id',
    'txid',
    'position_id',
    'order_id',
    'record_id',
  ]);
  const taxIdUnverified = Boolean(taxIdRaw && !verifiedExternalIdRaw);
  const externalId = verifiedExternalIdRaw
    ? neutralizeCsvFormulaText(verifiedExternalIdRaw)
    : taxIdRaw
      ? neutralizeCsvFormulaText(taxIdRaw)
      : null;

  let eventType: WalletLedgerEventType = 'OTHER';
  let status: 'POSTED' | 'QUARANTINED' = 'POSTED';
  let quarantineReason: string | undefined;
  let asset = '';
  let amount = '0';
  let quoteAsset: string | null = null;
  let quoteAmount: string | null = null;
  let feeAsset: string | null = null;
  let feeAmount: string | null = null;
  let side: 'BUY' | 'SELL' | 'IN' | 'OUT' | 'NEUTRAL' | null = null;
  let accountBucket = 'SPOT';

  const statusRaw = getField(row, ['status', 'state']).trim().toUpperCase();
  const knownOkStatuses = new Set(['', 'FILLED', 'SUCCESS', 'COMPLETED', 'SETTLED', 'DONE', 'CONFIRMED']);
  if (statusRaw && !knownOkStatuses.has(statusRaw)) {
    status = 'QUARANTINED';
    quarantineReason = `Unbekannter oder nicht abgeschlossener Status "${neutralizeCsvFormulaText(statusRaw)}".`;
  }

  switch (family) {
    case 'trading':
    case 'raw-trading-details': {
      const pair = cleanSymbol(getField(row, ['symbol', 'pair', 'market']));
      const [baseParsed, quoteParsed] = splitPair(pair);
      asset = cleanSymbol(getField(row, ['base_asset', 'coin', 'asset'])) || baseParsed;
      quoteAsset = cleanSymbol(getField(row, ['quote_asset', 'quote'])) || quoteParsed || null;
      const sideRaw = getField(row, ['side', 'direction', 'type']).toUpperCase();
      side = sideRaw === 'BUY' ? 'BUY' : sideRaw === 'SELL' ? 'SELL' : 'NEUTRAL';
      eventType = side === 'BUY' ? 'TRADE_BUY' : side === 'SELL' ? 'TRADE_SELL' : 'OTHER';
      const qty = parseOptionalDecimal(getField(row, ['quantity', 'qty', 'amount', 'size', 'executed_qty']));
      if (!asset || !qty) {
        return { event: null, error: `${fileName} Zeile ${rowIndex}: Asset oder Menge fehlt.` };
      }
      amount = side === 'SELL' ? negateDecimal(absDecimal(qty)) : absDecimal(qty);
      quoteAmount = parseOptionalDecimal(getField(row, ['quote_amount', 'total', 'notional', 'value']));
      feeAmount = parseOptionalDecimal(getField(row, ['fee', 'fee_amount', 'commission']));
      feeAsset = cleanSymbol(getField(row, ['fee_coin', 'fee_asset', 'fee_currency'])) || quoteAsset;
      accountBucket = family === 'raw-trading-details' ? 'SPOT_RAW' : 'SPOT';
      break;
    }

    case 'for-cointracker': {
      const recvQty = parseOptionalDecimal(getField(row, ['Received Quantity', 'received_quantity']));
      const recvCur = cleanSymbol(getField(row, ['Received Currency', 'received_currency']));
      const sentQty = parseOptionalDecimal(getField(row, ['Sent Quantity', 'sent_quantity']));
      const sentCur = cleanSymbol(getField(row, ['Sent Currency', 'sent_currency']));
      feeAmount = parseOptionalDecimal(getField(row, ['Fee Amount', 'fee_amount']));
      feeAsset = cleanSymbol(getField(row, ['Fee Currency', 'fee_currency'])) || null;
      if (recvCur && recvQty && sentCur && sentQty) {
        eventType = 'TRADE_BUY';
        side = 'BUY';
        asset = recvCur;
        amount = absDecimal(recvQty);
        quoteAsset = sentCur;
        quoteAmount = absDecimal(sentQty);
      } else if (recvCur && recvQty) {
        eventType = 'DEPOSIT';
        side = 'IN';
        asset = recvCur;
        amount = absDecimal(recvQty);
      } else if (sentCur && sentQty) {
        eventType = 'WITHDRAWAL';
        side = 'OUT';
        asset = sentCur;
        amount = negateDecimal(absDecimal(sentQty));
      } else {
        status = 'QUARANTINED';
        quarantineReason = 'CoinTracker-Zeile ohne Received/Sent-Menge.';
        asset = recvCur || sentCur || 'UNKNOWN';
      }
      accountBucket = 'TAX_EXPORT_COINTRACKER';
      break;
    }

    case 'for-cointracking': {
      const txType = getField(row, ['Type', 'type']).toUpperCase();
      const buyAmt = parseOptionalDecimal(getField(row, ['Buy Amount', 'buy_amount', 'Buy']));
      const buyCur = cleanSymbol(getField(row, ['Buy Currency', 'buy_currency', 'Cur.']));
      const sellAmt = parseOptionalDecimal(getField(row, ['Sell Amount', 'sell_amount', 'Sell']));
      const sellCur = cleanSymbol(getField(row, ['Sell Currency', 'sell_currency']));
      feeAmount = parseOptionalDecimal(getField(row, ['Fee', 'fee_amount']));
      feeAsset = cleanSymbol(getField(row, ['Fee Currency', 'fee_currency'])) || null;
      if (buyCur && buyAmt && sellCur && sellAmt) {
        eventType = 'TRADE_BUY';
        side = 'BUY';
        asset = buyCur;
        amount = absDecimal(buyAmt);
        quoteAsset = sellCur;
        quoteAmount = absDecimal(sellAmt);
      } else if (txType.includes('DEPOSIT') && buyCur && buyAmt) {
        eventType = 'DEPOSIT';
        side = 'IN';
        asset = buyCur;
        amount = absDecimal(buyAmt);
      } else if (txType.includes('WITHDRAW') && sellCur && sellAmt) {
        eventType = 'WITHDRAWAL';
        side = 'OUT';
        asset = sellCur;
        amount = negateDecimal(absDecimal(sellAmt));
      } else {
        status = 'QUARANTINED';
        quarantineReason = `Unbekannter CoinTracking-Typ "${neutralizeCsvFormulaText(txType)}".`;
        asset = buyCur || sellCur || 'UNKNOWN';
      }
      accountBucket = 'TAX_EXPORT_COINTRACKING';
      break;
    }

    case 'deposit-withdraw': {
      const dir = getField(row, ['type', 'direction', 'action']).toUpperCase();
      asset = cleanSymbol(getField(row, ['coin', 'asset', 'currency']));
      const qty = parseOptionalDecimal(getField(row, ['amount', 'quantity']));
      feeAmount = parseOptionalDecimal(getField(row, ['fee', 'fee_amount']));
      feeAsset = cleanSymbol(getField(row, ['fee_coin', 'fee_asset'])) || asset || null;
      if (!asset || !qty) {
        return { event: null, error: `${fileName} Zeile ${rowIndex}: Asset oder Betrag fehlt.` };
      }
      if (dir.includes('DEPOSIT') || dir === 'IN') {
        eventType = 'DEPOSIT';
        side = 'IN';
        amount = absDecimal(qty);
      } else if (dir.includes('WITHDRAW') || dir === 'OUT') {
        eventType = 'WITHDRAWAL';
        side = 'OUT';
        amount = negateDecimal(absDecimal(qty));
      } else {
        status = 'QUARANTINED';
        quarantineReason = `Unbekannte Transferrichtung "${neutralizeCsvFormulaText(dir)}".`;
        amount = qty;
      }
      accountBucket = 'FUNDING';
      break;
    }

    case 'dust-collector': {
      asset = cleanSymbol(getField(row, ['target_coin', 'to_coin', 'coin', 'asset'])) || 'USDT';
      quoteAsset = cleanSymbol(getField(row, ['source_coin', 'from_coin'])) || null;
      const qty = parseOptionalDecimal(getField(row, ['converted_amount', 'target_amount', 'amount']));
      quoteAmount = parseOptionalDecimal(getField(row, ['source_amount', 'dust_amount']));
      feeAmount = parseOptionalDecimal(getField(row, ['fee', 'fee_amount']));
      feeAsset = cleanSymbol(getField(row, ['fee_coin', 'fee_asset'])) || asset;
      if (!qty) {
        return { event: null, error: `${fileName} Zeile ${rowIndex}: Dust-Betrag fehlt.` };
      }
      eventType = 'DUST_CONVERSION';
      side = 'IN';
      amount = absDecimal(qty);
      accountBucket = 'SPOT';
      break;
    }

    case 'staking': {
      asset = cleanSymbol(getField(row, ['coin', 'asset', 'currency']));
      const qty = parseOptionalDecimal(getField(row, ['amount', 'reward', 'quantity']));
      if (!asset || !qty) {
        return { event: null, error: `${fileName} Zeile ${rowIndex}: Staking-Asset oder Betrag fehlt.` };
      }
      eventType = 'STAKING_REWARD';
      side = 'IN';
      amount = absDecimal(qty);
      accountBucket = 'EARN_STAKING';
      break;
    }

    case 'structured-products': {
      asset = cleanSymbol(getField(row, ['settlement_coin', 'coin', 'asset', 'currency']));
      const qty = parseOptionalDecimal(getField(row, ['payout', 'amount', 'profit', 'quantity']));
      if (!asset || !qty) {
        return { event: null, error: `${fileName} Zeile ${rowIndex}: Structured-Product-Daten unvollständig.` };
      }
      eventType = 'STRUCTURED_PRODUCT';
      side = qty.startsWith('-') ? 'OUT' : 'IN';
      amount = qty;
      accountBucket = 'STRUCTURED';
      break;
    }

    case 'position_futures': {
      asset = cleanSymbol(getField(row, ['margin_coin', 'settlement_coin', 'quote_asset', 'coin'])) || 'USDT';
      const pnl = parseOptionalDecimal(getField(row, ['realized_pnl', 'pnl', 'net_pnl', 'amount']));
      feeAmount = parseOptionalDecimal(getField(row, ['fee', 'funding_fee', 'commission']));
      feeAsset = cleanSymbol(getField(row, ['fee_coin', 'fee_asset'])) || asset;
      if (!pnl) {
        return { event: null, error: `${fileName} Zeile ${rowIndex}: Futures realized_pnl fehlt.` };
      }
      eventType = 'FUTURES_POSITION_SUMMARY';
      side = pnl.startsWith('-') ? 'OUT' : 'IN';
      amount = pnl;
      accountBucket = 'FUTURES';
      break;
    }

    case 'others': {
      asset = cleanSymbol(getField(row, ['coin', 'asset', 'currency']));
      const qty = parseOptionalDecimal(getField(row, ['amount', 'quantity']));
      const subtype = getField(row, ['type', 'category', 'remark', 'note']);
      if (!asset || !qty) {
        return { event: null, error: `${fileName} Zeile ${rowIndex}: Asset oder Betrag fehlt.` };
      }
      eventType = 'OTHER';
      side = qty.startsWith('-') ? 'OUT' : 'IN';
      amount = qty;
      accountBucket = 'OTHER';
      if (!subtype) {
        status = 'QUARANTINED';
        quarantineReason = 'Sonstiger Vorgang ohne Typ-Klassifizierung.';
      }
      break;
    }
  }

  const rawNote = getField(row, ['note', 'remark', 'comment', 'category', 'symbol', 'pair']);
  const note = rawNote ? neutralizeCsvFormulaText(rawNote) : undefined;

  // Deterministic content hash over normalized fields (for idempotency)
  const contentHash = sha256Hex(
    JSON.stringify({
      family,
      timestampUtc,
      eventType,
      asset,
      amount,
      quoteAsset,
      quoteAmount,
      feeAsset,
      feeAmount,
      side,
      externalId: verifiedExternalIdRaw ? externalId : null,
      taxId: taxIdRaw || null,
      rowIndex: verifiedExternalIdRaw ? null : undefined,
      note: note ?? null,
    })
  );

  // Ambiguity fingerprint (without rowIndex/taxId) to flag possible duplicate fills lacking fill IDs
  const eventId = `ev_${contentHash.slice(0, 16)}_${rowIndex}`;

  return {
    event: {
      eventId,
      batchId,
      ownerId,
      sourceFamily: family,
      sourceFile: fileName,
      timestampUtc,
      eventType,
      status,
      quarantineReason,
      asset,
      amount,
      quoteAsset,
      quoteAmount,
      feeAsset,
      feeAmount,
      side,
      accountBucket,
      externalId,
      taxIdUnverified,
      contentHash,
      note,
    },
  };
}

function splitPair(pair: string): [string, string] {
  if (!pair) return ['', ''];
  for (const sep of ['/', '-', '_']) {
    if (pair.includes(sep)) {
      const [a, b] = pair.split(sep);
      return [a || '', b || ''];
    }
  }
  for (const quote of ['USDT', 'USDC', 'BTC', 'ETH', 'EUR', 'USD']) {
    if (pair.endsWith(quote) && pair.length > quote.length) {
      return [pair.slice(0, -quote.length), quote];
    }
  }
  return [pair, ''];
}
