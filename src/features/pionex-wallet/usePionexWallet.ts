import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ImportBatchRecord,
  ImportCommitResult,
  ImportPreviewResult,
  OwnerAuthSessionInfo,
  PionexCsvFamily,
  ReconciliationReport,
  WalletLedgerEvent,
  WalletSnapshot,
} from '../../types/pionexWallet';

export interface PaperSnapshotImportPayload {
  mode: 'ONE_TIME_PAPER_SNAPSHOT';
  continuousSync: false;
  importedAtUtc: string;
  sourceFetchedAtUtc: string | null;
  capitalUsdtString: string;
  capitalUsd: number;
}

export function usePionexWallet(isActiveTab: boolean) {
  // In-memory owner bearer token ONLY (never stored in localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<OwnerAuthSessionInfo | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  const [snapshot, setSnapshot] = useState<WalletSnapshot | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState<boolean>(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const [batches, setBatches] = useState<ImportBatchRecord[]>([]);
  const [events, setEvents] = useState<WalletLedgerEvent[]>([]);
  const [reconciliation, setReconciliation] = useState<ReconciliationReport | null>(null);

  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [importBusy, setImportBusy] = useState<boolean>(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [lastCommit, setLastCommit] = useState<ImportCommitResult | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);

  const clearAllSensitiveState = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    setAuthToken(null);
    setSnapshot(null);
    setSnapshotError(null);
    setBatches([]);
    setEvents([]);
    setReconciliation(null);
    setPreview(null);
    setImportError(null);
    setLastCommit(null);
  }, []);

  const authHeaders = useCallback(
    (tokenOverride?: string | null): Record<string, string> => {
      const tok = tokenOverride ?? authToken;
      return tok
        ? { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }
        : { 'Content-Type': 'application/json' };
    },
    [authToken]
  );

  const refreshAuthStatus = useCallback(async (tokenOverride?: string | null) => {
    try {
      const res = await fetch('/api/pionex-wallet/auth/status', {
        headers: authHeaders(tokenOverride),
        cache: 'no-store',
      });
      const json = await res.json();
      if (json.success && json.session) {
        setAuthStatus(json.session);
      }
    } catch {
      // Ignore transient probe errors
    }
  }, [authHeaders]);

  useEffect(() => {
    if (isActiveTab) {
      void refreshAuthStatus();
    }
  }, [isActiveTab, refreshAuthStatus]);

  const fetchSnapshot = useCallback(
    async (force = false, tokenOverride?: string | null) => {
      const tok = tokenOverride ?? authToken;
      if (!tok) return null;
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
      }
      const controller = new AbortController();
      activeAbortRef.current = controller;
      setSnapshotLoading(true);
      setSnapshotError(null);
      try {
        const res = await fetch(`/api/pionex-wallet/snapshot${force ? '?force=1' : ''}`, {
          headers: authHeaders(tok),
          cache: 'no-store',
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          clearAllSensitiveState();
          setAuthError('Sitzung abgelaufen oder nicht autorisiert. Bitte erneut anmelden.');
          return null;
        }
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setSnapshot(json.snapshot);
        return json.snapshot as WalletSnapshot;
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setSnapshotError(err?.message || 'Wallet-Snapshot konnte nicht abgerufen werden.');
        }
        return null;
      } finally {
        setSnapshotLoading(false);
      }
    },
    [authToken, authHeaders, clearAllSensitiveState]
  );

  const fetchJournalAndReconciliation = useCallback(
    async (tokenOverride?: string | null) => {
      const tok = tokenOverride ?? authToken;
      if (!tok) return;
      try {
        const [jRes, rRes] = await Promise.all([
          fetch('/api/pionex-wallet/journal', { headers: authHeaders(tok), cache: 'no-store' }),
          fetch('/api/pionex-wallet/reconciliation', { headers: authHeaders(tok), cache: 'no-store' }),
        ]);
        if (jRes.status === 401 || rRes.status === 401) {
          clearAllSensitiveState();
          return;
        }
        const jJson = await jRes.json();
        const rJson = await rRes.json();
        if (jJson.success) {
          setBatches(jJson.batches || []);
          setEvents(jJson.events || []);
        }
        if (rJson.success) {
          setReconciliation(rJson.report || null);
        }
      } catch {
        // Keep previous state on transient network error
      }
    },
    [authToken, authHeaders, clearAllSensitiveState]
  );

  // 15s polling ONLY while authenticated, tab is active, and browser document is visible
  useEffect(() => {
    if (!isActiveTab || !authToken) {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      pollTimerRef.current = window.setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === 'visible') {
          const snap = await fetchSnapshot(false);
          const nextDelay = Math.max(15_000, snap?.pollRecommendedMs ?? 15_000);
          scheduleNext(nextDelay);
        } else {
          scheduleNext(15_000);
        }
      }, delayMs);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void fetchSnapshot(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    void fetchSnapshot(false).then((snap) => {
      const delay = Math.max(15_000, snap?.pollRecommendedMs ?? 15_000);
      scheduleNext(delay);
    });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }
    };
  }, [isActiveTab, authToken, fetchSnapshot]);

  const handleLoginOrClaim = useCallback(
    async (mode: 'login' | 'claim', ownerId: string, passcode: string) => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await fetch(`/api/pionex-wallet/auth/${mode}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({ ownerId, passcode }),
        });
        const json = await res.json();
        if (!res.ok || !json.success || !json.token) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setAuthToken(json.token);
        await refreshAuthStatus(json.token);
        await Promise.all([
          fetchSnapshot(true, json.token),
          fetchJournalAndReconciliation(json.token),
        ]);
      } catch (err: any) {
        setAuthError(err?.message || 'Authentifizierung fehlgeschlagen.');
      } finally {
        setAuthBusy(false);
      }
    },
    [refreshAuthStatus, fetchSnapshot, fetchJournalAndReconciliation]
  );

  const handleLogout = useCallback(async () => {
    const tok = authToken;
    clearAllSensitiveState();
    try {
      await fetch('/api/pionex-wallet/auth/logout', {
        method: 'POST',
        headers: authHeaders(tok),
        cache: 'no-store',
      });
    } catch {}
    await refreshAuthStatus(null);
  }, [authToken, clearAllSensitiveState, authHeaders, refreshAuthStatus]);

  const handlePreviewFile = useCallback(
    async (file: File) => {
      if (!authToken) return;
      setImportBusy(true);
      setImportError(null);
      setLastCommit(null);
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        const contentBase64 = btoa(binary);
        const res = await fetch('/api/pionex-wallet/import/preview', {
          method: 'POST',
          headers: authHeaders(),
          cache: 'no-store',
          body: JSON.stringify({ fileName: file.name, contentBase64 }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || `Vorschau fehlgeschlagen (HTTP ${res.status})`);
        }
        setPreview(json.preview);
      } catch (err: any) {
        setImportError(err?.message || 'Datei konnte nicht analysiert werden.');
      } finally {
        setImportBusy(false);
      }
    },
    [authToken, authHeaders]
  );

  const handleCommitPreview = useCallback(
    async (
      canonicalTradeSource: PionexCsvFamily | null,
      conflictResolutions: Record<string, 'KEEP_EXISTING' | 'IMPORT_AS_NEW'>
    ) => {
      if (!authToken || !preview) return;
      setImportBusy(true);
      setImportError(null);
      try {
        const res = await fetch('/api/pionex-wallet/import/commit', {
          method: 'POST',
          headers: authHeaders(),
          cache: 'no-store',
          body: JSON.stringify({
            previewId: preview.previewId,
            canonicalTradeSource,
            conflictResolutions,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || `Commit fehlgeschlagen (HTTP ${res.status})`);
        }
        setLastCommit(json.result);
        setPreview(null);
        await fetchJournalAndReconciliation();
      } catch (err: any) {
        setImportError(err?.message || 'Import-Commit fehlgeschlagen.');
      } finally {
        setImportBusy(false);
      }
    },
    [authToken, preview, authHeaders, fetchJournalAndReconciliation]
  );

  const handleRollbackBatch = useCallback(
    async (batchId: string) => {
      if (!authToken) return;
      setImportBusy(true);
      setImportError(null);
      try {
        const res = await fetch(`/api/pionex-wallet/batches/${encodeURIComponent(batchId)}`, {
          method: 'DELETE',
          headers: authHeaders(),
          cache: 'no-store',
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || `Rollback fehlgeschlagen (HTTP ${res.status})`);
        }
        await fetchJournalAndReconciliation();
      } catch (err: any) {
        setImportError(err?.message || 'Rollback fehlgeschlagen.');
      } finally {
        setImportBusy(false);
      }
    },
    [authToken, authHeaders, fetchJournalAndReconciliation]
  );

  const requestOneTimePaperSnapshot = useCallback(async (): Promise<PaperSnapshotImportPayload> => {
    if (!authToken) {
      throw new Error('Eigentümer-Anmeldung erforderlich.');
    }
    const res = await fetch('/api/pionex-wallet/paper-snapshot', {
      method: 'POST',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const json = await res.json();
    if (!res.ok || !json.success || !json.paperSnapshot) {
      throw new Error(json.error || 'Paper-Snapshot konnte nicht erstellt werden.');
    }
    return json.paperSnapshot as PaperSnapshotImportPayload;
  }, [authToken, authHeaders]);

  return {
    authenticated: Boolean(authToken),
    authStatus,
    authError,
    authBusy,
    snapshot,
    snapshotLoading,
    snapshotError,
    batches,
    events,
    reconciliation,
    preview,
    importBusy,
    importError,
    lastCommit,
    handleLoginOrClaim,
    handleLogout,
    fetchSnapshot,
    fetchJournalAndReconciliation,
    handlePreviewFile,
    handleCommitPreview,
    clearPreview: () => setPreview(null),
    handleRollbackBatch,
    requestOneTimePaperSnapshot,
  };
}
