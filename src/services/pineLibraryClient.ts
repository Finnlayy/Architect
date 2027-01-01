import type {
  OHLCVCandle,
  PineBatchJob,
  PineLibraryFile,
  PineLibraryScanResponse,
  StrategyDefinition,
} from '../types/terminal';

async function parseJsonResponse<T>(res: Response, fallbackMsg: string): Promise<T> {
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.success) {
    throw new Error(payload?.error || fallbackMsg);
  }
  return payload as T;
}

export async function fetchPineLibraryFiles(): Promise<PineLibraryScanResponse> {
  const res = await fetch('/api/pine/files');
  const data = await parseJsonResponse<{ success: true } & PineLibraryScanResponse>(
    res,
    'Pine-Ordner konnte nicht geladen werden.'
  );
  return {
    directory: data.directory,
    scannedAt: data.scannedAt,
    files: data.files || [],
  };
}

export async function readPineLibraryFileSource(
  relativePath: string
): Promise<{ file: PineLibraryFile; source: string }> {
  const res = await fetch(`/api/pine/files/read?path=${encodeURIComponent(relativePath)}`);
  const data = await parseJsonResponse<{ success: true; file: PineLibraryFile; source: string }>(
    res,
    'Pine-Datei konnte nicht gelesen werden.'
  );
  return { file: data.file, source: data.source };
}

export async function uploadPineLibraryFiles(
  files: Array<{ fileName: string; content: string }>
): Promise<{ saved: PineLibraryFile[]; library: PineLibraryScanResponse }> {
  const res = await fetch('/api/pine/files/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files }),
  });
  const data = await parseJsonResponse<{
    success: true;
    saved: PineLibraryFile[];
    library: PineLibraryScanResponse;
  }>(res, 'Upload der .pine-Dateien fehlgeschlagen.');
  return { saved: data.saved, library: data.library };
}

export async function deletePineLibraryFileRemote(
  relativePath: string
): Promise<PineLibraryScanResponse> {
  const res = await fetch(`/api/pine/files?path=${encodeURIComponent(relativePath)}`, {
    method: 'DELETE',
  });
  const data = await parseJsonResponse<{ success: true; library: PineLibraryScanResponse }>(
    res,
    'Pine-Datei konnte nicht gelöscht werden.'
  );
  return data.library;
}

export async function startPineBatchBacktest(
  strategy: StrategyDefinition,
  relativePaths?: string[],
  customCandles?: OHLCVCandle[] | null
): Promise<PineBatchJob> {
  const res = await fetch('/api/pine/batch/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      strategy,
      ...(relativePaths?.length ? { relativePaths } : {}),
      ...(customCandles?.length ? { customCandles } : {}),
    }),
  });
  const data = await parseJsonResponse<{ success: true; job: PineBatchJob }>(
    res,
    'Batch-Backtest konnte nicht gestartet werden.'
  );
  return data.job;
}

export async function fetchPineBatchJob(jobId: string): Promise<PineBatchJob> {
  const res = await fetch(`/api/pine/batch/${encodeURIComponent(jobId)}`);
  const data = await parseJsonResponse<{ success: true; job: PineBatchJob }>(
    res,
    'Batch-Status konnte nicht abgerufen werden.'
  );
  return data.job;
}

export async function cancelPineBatchBacktest(jobId: string): Promise<PineBatchJob> {
  const res = await fetch(`/api/pine/batch/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
  });
  const data = await parseJsonResponse<{ success: true; job: PineBatchJob }>(
    res,
    'Batch-Backtest konnte nicht abgebrochen werden.'
  );
  return data.job;
}
