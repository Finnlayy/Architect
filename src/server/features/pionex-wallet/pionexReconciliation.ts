import fs from 'node:fs';
import path from 'node:path';
import type {
  ImportBatchRecord,
  ReconciliationAssetRow,
  ReconciliationReport,
  WalletLedgerEvent,
  WalletSnapshot,
} from '../../../types/pionexWallet';
import { addDecimal, isZeroDecimal, subDecimal } from './decimalMath';

export interface PersistedOwnerLedgerStore {
  schemaVersion: 1;
  ownerId: string;
  updatedAtUtc: string;
  batches: ImportBatchRecord[];
  events: WalletLedgerEvent[];
}

export function getOwnerLedgerStorePath(storageDir: string, ownerId: string): string {
  const safeOwner = ownerId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return path.join(storageDir, `${safeOwner}.json`);
}

export function loadOwnerLedgerStore(
  storageDir: string,
  ownerId: string
): PersistedOwnerLedgerStore {
  const filePath = getOwnerLedgerStorePath(storageDir, ownerId);
  if (!fs.existsSync(filePath)) {
    return {
      schemaVersion: 1,
      ownerId,
      updatedAtUtc: new Date().toISOString(),
      batches: [],
      events: [],
    };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as PersistedOwnerLedgerStore;
  if (!parsed || parsed.ownerId !== ownerId) {
    throw new Error('Eigentümer-Mismatch im gespeicherten Wallet-Journal.');
  }
  return parsed;
}

export function saveOwnerLedgerStoreAtomic(
  storageDir: string,
  store: PersistedOwnerLedgerStore
): void {
  fs.mkdirSync(storageDir, { recursive: true });
  const targetPath = getOwnerLedgerStorePath(storageDir, store.ownerId);
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  const payload: PersistedOwnerLedgerStore = {
    ...store,
    updatedAtUtc: new Date().toISOString(),
  };
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

/**
 * Honest reconciliation comparing canonical posted CSV ledger flows against Live Spot balances.
 * ALWAYS returns UNRECONCILED unless verified opening balances exist, live Spot is OK,
 * zero rows are quarantined, and every asset delta equals 0.
 */
export function buildPionexReconciliationReport(
  ownerId: string,
  events: readonly WalletLedgerEvent[],
  snapshot: WalletSnapshot | null,
  options?: { openingBalancesVerified?: boolean }
): ReconciliationReport {
  const reasons: string[] = [];
  const openingBalancesVerified = Boolean(options?.openingBalancesVerified);

  if (!openingBalancesVerified) {
    reasons.push(
      'Keine verifizierten Eröffnungssalden vorhanden (Anfangsbestand vor erstem CSV-Zeitstempel unbekannt).'
    );
  }

  const quarantinedCount = events.filter((e) => e.status === 'QUARANTINED').length;
  if (quarantinedCount > 0) {
    reasons.push(
      `${quarantinedCount} Buchung(en) befinden sich in Quarantäne und wurden nicht automatisch verbucht.`
    );
  }

  const excludedAlternativeSourceCount = events.filter(
    (e) => e.status === 'EXCLUDED_ALTERNATIVE_SOURCE'
  ).length;

  const spotLiveMap = new Map<string, string>();
  const hasLiveSpot = snapshot?.spotBalances.status === 'OK' && Boolean(snapshot.spotBalances.data);
  if (!hasLiveSpot) {
    reasons.push('Aktuelle Live-Spot-Bestände sind nicht im Status OK verfügbar.');
  } else if (snapshot?.spotBalances.data) {
    for (const row of snapshot.spotBalances.data.assets) {
      spotLiveMap.set(row.coin, row.total);
    }
  }

  const netFlows = new Map<string, string>();
  for (const ev of events) {
    if (ev.status !== 'POSTED') continue;
    if (ev.eventType === 'FUTURES_POSITION_SUMMARY') continue;

    const prevMain = netFlows.get(ev.asset) ?? '0';
    netFlows.set(ev.asset, addDecimal(prevMain, ev.amount));

    if (ev.quoteAsset && ev.quoteAmount) {
      const quoteDelta =
        ev.eventType === 'TRADE_BUY' ? subDecimal('0', ev.quoteAmount) : ev.quoteAmount;
      const prevQuote = netFlows.get(ev.quoteAsset) ?? '0';
      netFlows.set(ev.quoteAsset, addDecimal(prevQuote, quoteDelta));
    }

    if (ev.feeAsset && ev.feeAmount) {
      const prevFee = netFlows.get(ev.feeAsset) ?? '0';
      netFlows.set(ev.feeAsset, subDecimal(prevFee, ev.feeAmount));
    }
  }

  const allAssets = Array.from(new Set([...netFlows.keys(), ...spotLiveMap.keys()])).sort();
  const assets: ReconciliationAssetRow[] = [];
  let hasNonZeroDelta = false;

  for (const asset of allAssets) {
    const ledgerNetFlow = netFlows.get(asset) ?? '0';
    const liveSpotTotal = hasLiveSpot ? (spotLiveMap.get(asset) ?? '0') : null;
    const delta = liveSpotTotal !== null ? subDecimal(liveSpotTotal, ledgerNetFlow) : null;
    if (delta !== null && !isZeroDecimal(delta)) {
      hasNonZeroDelta = true;
    }
    assets.push({
      asset,
      ledgerNetFlow,
      liveSpotTotal,
      delta,
      note: !openingBalancesVerified
        ? 'Ohne Eröffnungssaldo nicht vollständig abgleichbar.'
        : delta === '0'
          ? 'Abgeglichen'
          : 'Differenz erkannt',
    });
  }

  if (hasNonZeroDelta) {
    reasons.push(
      'Mindestens ein Asset weist eine Differenz zwischen CSV-Nettofluss und Live-Spot-Bestand auf.'
    );
  }

  const status =
    openingBalancesVerified &&
    hasLiveSpot &&
    quarantinedCount === 0 &&
    !hasNonZeroDelta &&
    allAssets.length > 0
      ? 'RECONCILED'
      : 'UNRECONCILED';

  return {
    schemaVersion: 1,
    ownerId,
    generatedAtUtc: new Date().toISOString(),
    status,
    openingBalancesVerified,
    reasons,
    quarantinedCount,
    excludedAlternativeSourceCount,
    assets,
  };
}
