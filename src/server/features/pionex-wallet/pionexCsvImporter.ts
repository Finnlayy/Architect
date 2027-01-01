import crypto from 'node:crypto';
import path from 'node:path';
import {
  PIONEX_IMPORT_LIMITS,
  type ImportBatchRecord,
  type ImportCommitResult,
  type ImportConflictCandidate,
  type ImportFilePreviewSummary,
  type ImportPreviewResult,
  type PionexCsvFamily,
  type ReconciliationReport,
  type WalletLedgerEvent,
  type WalletSnapshot,
} from '../../../types/pionexWallet';
import { extractUploadedFiles, parseCsvTableStrict } from './csvZipSecurity';
import {
  detectPionexCsvFamily,
  parsePionexFamilyRow,
  TRADE_SOURCE_FAMILIES,
} from './pionexCsvParsers';
import {
  buildPionexReconciliationReport,
  loadOwnerLedgerStore,
  saveOwnerLedgerStoreAtomic,
  type PersistedOwnerLedgerStore,
} from './pionexReconciliation';

interface PendingPreviewSession {
  preview: ImportPreviewResult;
  ownerId: string;
  createdAtMs: number;
  parsedEvents: WalletLedgerEvent[];
  conflictEventIds: Set<string>;
}

const PREVIEW_TTL_MS = 30 * 60 * 1000;
const TRADE_SOURCE_PRIORITY: PionexCsvFamily[] = [
  'trading',
  'raw-trading-details',
  'for-cointracker',
  'for-cointracking',
];

export class PionexCsvImporterService {
  private readonly storageDir: string;
  private readonly pendingPreviews = new Map<string, PendingPreviewSession>();

  constructor(storageDir: string = path.join(process.cwd(), 'data', 'pionex-wallet')) {
    this.storageDir = storageDir;
  }

  clearOwnerTransientState(ownerId: string): void {
    for (const [id, session] of this.pendingPreviews.entries()) {
      if (session.ownerId === ownerId) {
        this.pendingPreviews.delete(id);
      }
    }
  }

  private pruneExpiredPreviews(): void {
    const now = Date.now();
    for (const [id, sess] of this.pendingPreviews.entries()) {
      if (now - sess.createdAtMs > PREVIEW_TTL_MS) {
        this.pendingPreviews.delete(id);
      }
    }
  }

  previewImport(ownerId: string, uploadFileName: string, rawBuffer: Buffer): ImportPreviewResult {
    this.pruneExpiredPreviews();
    const extracted = extractUploadedFiles(uploadFileName, rawBuffer);
    const existingStore = loadOwnerLedgerStore(this.storageDir, ownerId);

    const existingHashSet = new Set(existingStore.events.map((e) => e.contentHash));
    const existingAmbiguityMap = new Map<string, WalletLedgerEvent>();
    for (const ev of existingStore.events) {
      existingAmbiguityMap.set(buildAmbiguityKey(ev), ev);
    }

    const previewId = `prev_${crypto.randomBytes(10).toString('hex')}`;
    const provisionalBatchId = `batch_${crypto.randomBytes(8).toString('hex')}`;

    const fileSummaries: ImportFilePreviewSummary[] = [];
    const parsedEvents: WalletLedgerEvent[] = [];
    const parseErrors: string[] = [];
    const availableTradeSourcesSet = new Set<PionexCsvFamily>();
    let totalRowsRemaining = PIONEX_IMPORT_LIMITS.maxTotalRows;
    let totalRows = 0;

    for (const file of extracted) {
      const table = parseCsvTableStrict(file.contentUtf8, totalRowsRemaining);
      totalRowsRemaining -= table.rowCount;
      totalRows += table.rowCount;

      const family = detectPionexCsvFamily(file.fileName, table.headers);
      let validRows = 0;
      let quarantinedRows = 0;
      let errorRows = 0;
      let minTs: string | null = null;
      let maxTs: string | null = null;

      if (family === 'UNKNOWN') {
        if (table.rowCount > 0) {
          errorRows = table.rowCount;
          parseErrors.push(`${file.fileName}: Unbekanntes CSV-Schema (${table.headers.join(', ')}).`);
        }
      } else {
        if (TRADE_SOURCE_FAMILIES.includes(family) && table.rowCount > 0) {
          availableTradeSourcesSet.add(family);
        }
        for (let idx = 0; idx < table.rows.length; idx++) {
          const res = parsePionexFamilyRow({
            family,
            fileName: file.fileName,
            rowIndex: idx + 2,
            row: table.rows[idx],
            ownerId,
            batchId: provisionalBatchId,
          });
          if (res.error || !res.event) {
            errorRows += 1;
            parseErrors.push(res.error || `${file.fileName} Zeile ${idx + 2}: Parse-Fehler.`);
            continue;
          }
          const ev = res.event;
          parsedEvents.push(ev);
          if (ev.status === 'QUARANTINED') quarantinedRows += 1;
          else validRows += 1;
          if (!minTs || ev.timestampUtc < minTs) minTs = ev.timestampUtc;
          if (!maxTs || ev.timestampUtc > maxTs) maxTs = ev.timestampUtc;
        }
      }

      fileSummaries.push({
        fileName: file.fileName,
        family,
        rowCount: table.rowCount,
        validRows,
        quarantinedRows,
        errorRows,
        minTimestampUtc: minTs,
        maxTimestampUtc: maxTs,
        fileSha256: file.sha256,
      });
    }

    const availableTradeSources = TRADE_SOURCE_PRIORITY.filter((f) =>
      availableTradeSourcesSet.has(f)
    );
    const recommendedCanonicalTradeSource = availableTradeSources[0] ?? null;

    const conflicts: ImportConflictCandidate[] = [];
    const conflictEventIds = new Set<string>();
    const seenBatchHashes = new Set<string>();
    const seenBatchAmbiguity = new Map<string, WalletLedgerEvent>();
    let duplicateSkipCount = 0;

    for (const ev of parsedEvents) {
      if (existingHashSet.has(ev.contentHash)) {
        duplicateSkipCount += 1;
        continue;
      }

      const ambKey = buildAmbiguityKey(ev);
      const hasVerifiedId = Boolean(ev.externalId && !ev.taxIdUnverified);
      const sameBatchExactDup = seenBatchHashes.has(ev.contentHash);
      const existingAmbiguous = existingAmbiguityMap.get(ambKey);
      const sameBatchAmbiguous = seenBatchAmbiguity.get(ambKey);

      if (sameBatchExactDup || (!hasVerifiedId && (existingAmbiguous || sameBatchAmbiguous))) {
        const refEv = existingAmbiguous ?? sameBatchAmbiguous ?? ev;
        const reason = ev.taxIdUnverified
          ? 'TAX_ID_UNVERIFIED: tax_id gilt nicht als bestätigte Fill-ID — möglicher Duplikat-Eintrag.'
          : 'Identischer Zeitstempel/Asset/Betrag ohne eindeutige Fill-ID — manuelle Entscheidung erforderlich.';
        conflicts.push({
          conflictId: `conf_${ev.eventId}`,
          incomingEvent: ev,
          existingEventId: existingAmbiguous ? existingAmbiguous.eventId : refEv.eventId,
          reason,
        });
        conflictEventIds.add(ev.eventId);
        continue;
      }

      seenBatchHashes.add(ev.contentHash);
      if (!hasVerifiedId) {
        seenBatchAmbiguity.set(ambKey, ev);
      }
    }

    const allTimestamps = parsedEvents.map((e) => e.timestampUtc).sort();
    const minTimestampUtc = allTimestamps[0] ?? null;
    const maxTimestampUtc = allTimestamps[allTimestamps.length - 1] ?? null;

    const status: ImportPreviewResult['status'] =
      parsedEvents.length === 0 && parseErrors.length === 0
        ? 'EMPTY_IMPORT'
        : conflicts.length > 0
          ? 'CONFLICTS_REQUIRE_REVIEW'
          : 'READY_TO_COMMIT';

    const readyNewEventsCount = Math.max(
      0,
      parsedEvents.length - duplicateSkipCount - conflicts.length
    );

    const preview: ImportPreviewResult = {
      schemaVersion: 1,
      previewId,
      ownerId,
      uploadFileName,
      createdAtUtc: new Date().toISOString(),
      status,
      files: fileSummaries,
      totalRows,
      readyNewEventsCount,
      duplicateSkipCount,
      quarantinedCount: parsedEvents.filter((e) => e.status === 'QUARANTINED').length,
      errorCount: parseErrors.length,
      parseErrors: parseErrors.slice(0, 100),
      minTimestampUtc,
      maxTimestampUtc,
      availableTradeSources,
      recommendedCanonicalTradeSource,
      conflicts,
    };

    if (status !== 'EMPTY_IMPORT') {
      this.pendingPreviews.set(previewId, {
        preview,
        ownerId,
        createdAtMs: Date.now(),
        parsedEvents,
        conflictEventIds,
      });
    }

    return preview;
  }

  commitImport(
    ownerId: string,
    args: {
      previewId: string;
      canonicalTradeSource?: PionexCsvFamily | null;
      conflictResolutions?: Record<string, 'KEEP_EXISTING' | 'IMPORT_AS_NEW'>;
    }
  ): ImportCommitResult {
    this.pruneExpiredPreviews();
    const session = this.pendingPreviews.get(args.previewId);
    if (!session) {
      throw new Error('Import-Vorschau nicht gefunden oder abgelaufen. Bitte Datei erneut prüfen.');
    }
    if (session.ownerId !== ownerId) {
      throw new Error('Zugriff verweigert: Import-Vorschau gehört zu einem anderen Eigentümer.');
    }

    const store = loadOwnerLedgerStore(this.storageDir, ownerId);
    const existingHashes = new Set(store.events.map((e) => e.contentHash));

    const canonicalSource: PionexCsvFamily | null =
      args.canonicalTradeSource !== undefined
        ? args.canonicalTradeSource
        : session.preview.recommendedCanonicalTradeSource;

    if (
      canonicalSource &&
      session.preview.availableTradeSources.length > 0 &&
      !session.preview.availableTradeSources.includes(canonicalSource)
    ) {
      throw new Error(`Ausgewählte Trade-Quelle "${canonicalSource}" ist in diesem Upload nicht vorhanden.`);
    }

    const resolutions = args.conflictResolutions ?? {};
    for (const conflict of session.preview.conflicts) {
      const choice = resolutions[conflict.conflictId];
      if (choice !== 'KEEP_EXISTING' && choice !== 'IMPORT_AS_NEW') {
        throw new Error(
          `Offener Konflikt "${conflict.conflictId}" erfordert eine explizite Entscheidung (KEEP_EXISTING oder IMPORT_AS_NEW).`
        );
      }
    }

    const batchId = `batch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const eventsToCommit: WalletLedgerEvent[] = [];
    let skippedDuplicateCount = 0;
    let excludedAlternativeSourceCount = 0;

    for (const rawEv of session.parsedEvents) {
      if (existingHashes.has(rawEv.contentHash)) {
        skippedDuplicateCount += 1;
        continue;
      }

      if (session.conflictEventIds.has(rawEv.eventId)) {
        const choice = resolutions[`conf_${rawEv.eventId}`];
        if (choice === 'KEEP_EXISTING') {
          skippedDuplicateCount += 1;
          continue;
        }
      }

      const isTradeFamily = TRADE_SOURCE_FAMILIES.includes(rawEv.sourceFamily);
      let finalStatus = rawEv.status;
      let quarantineReason = rawEv.quarantineReason;

      if (isTradeFamily && canonicalSource && rawEv.sourceFamily !== canonicalSource) {
        finalStatus = 'EXCLUDED_ALTERNATIVE_SOURCE';
        quarantineReason = `Alternative Trade-Quelle (${rawEv.sourceFamily}) zugunsten von "${canonicalSource}" ausgeschlossen (kein Double-Counting).`;
        excludedAlternativeSourceCount += 1;
      }

      const committedEvent: WalletLedgerEvent = {
        ...rawEv,
        batchId,
        status: finalStatus,
        quarantineReason,
      };
      eventsToCommit.push(committedEvent);
      existingHashes.add(committedEvent.contentHash);
    }

    const batchRecord: ImportBatchRecord = {
      batchId,
      ownerId,
      uploadedAtUtc: new Date().toISOString(),
      uploadFileName: session.preview.uploadFileName,
      canonicalTradeSource: canonicalSource,
      fileSummaries: session.preview.files,
      committedEventCount: eventsToCommit.filter((e) => e.status === 'POSTED').length,
      quarantinedEventCount: eventsToCommit.filter((e) => e.status === 'QUARANTINED').length,
      skippedDuplicateCount,
      excludedAlternativeSourceCount,
      status: 'COMMITTED',
    };

    const nextStore: PersistedOwnerLedgerStore = {
      ...store,
      batches: [batchRecord, ...store.batches],
      events: [...store.events, ...eventsToCommit],
    };
    saveOwnerLedgerStoreAtomic(this.storageDir, nextStore);
    this.pendingPreviews.delete(args.previewId);

    return {
      schemaVersion: 1,
      batch: batchRecord,
      committedEventCount: eventsToCommit.length,
      skippedDuplicateCount,
      quarantinedEventCount: batchRecord.quarantinedEventCount,
      excludedAlternativeSourceCount,
    };
  }

  rollbackBatch(ownerId: string, batchId: string): {
    rolledBackBatchId: string;
    removedEventsCount: number;
  } {
    const store = loadOwnerLedgerStore(this.storageDir, ownerId);
    const target = store.batches.find((b) => b.batchId === batchId);
    if (!target) {
      throw new Error(`Import-Batch "${batchId}" nicht gefunden.`);
    }
    if (target.status === 'ROLLED_BACK') {
      return { rolledBackBatchId: batchId, removedEventsCount: 0 };
    }

    const remainingEvents = store.events.filter((e) => e.batchId !== batchId);
    const removedEventsCount = store.events.length - remainingEvents.length;
    const updatedBatches = store.batches.map((b) =>
      b.batchId === batchId
        ? { ...b, status: 'ROLLED_BACK' as const, rolledBackAtUtc: new Date().toISOString() }
        : b
    );

    saveOwnerLedgerStoreAtomic(this.storageDir, {
      ...store,
      batches: updatedBatches,
      events: remainingEvents,
    });
    return { rolledBackBatchId: batchId, removedEventsCount };
  }

  getJournal(ownerId: string): {
    batches: ImportBatchRecord[];
    events: WalletLedgerEvent[];
  } {
    const store = loadOwnerLedgerStore(this.storageDir, ownerId);
    return { batches: store.batches, events: store.events };
  }

  buildReconciliationReport(
    ownerId: string,
    snapshot: WalletSnapshot | null,
    options?: { openingBalancesVerified?: boolean }
  ): ReconciliationReport {
    const store = loadOwnerLedgerStore(this.storageDir, ownerId);
    return buildPionexReconciliationReport(ownerId, store.events, snapshot, options);
  }
}

function buildAmbiguityKey(ev: WalletLedgerEvent): string {
  return [
    ev.sourceFamily,
    ev.timestampUtc,
    ev.eventType,
    ev.asset,
    ev.amount,
    ev.quoteAsset ?? '',
    ev.quoteAmount ?? '',
  ].join('|');
}
