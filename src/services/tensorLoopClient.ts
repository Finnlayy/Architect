import type {
  TensorLoopConfig,
  TensorLoopStateResponse,
  TensorOutcomeRequest,
  TensorScoreRequest,
  TensorScoreResponse,
} from '../shared/tensorLoopContracts';

export async function fetchTensorLoopState(): Promise<TensorLoopStateResponse | null> {
  try {
    const res = await fetch('/api/tensor-loop/state', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as TensorLoopStateResponse;
  } catch {
    return null;
  }
}

export async function updateTensorLoopConfigApi(
  patch: Partial<TensorLoopConfig>
): Promise<TensorLoopStateResponse | null> {
  try {
    const res = await fetch('/api/tensor-loop/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    return (await res.json()) as TensorLoopStateResponse;
  } catch {
    return null;
  }
}

export async function scoreTensorSignalApi(
  payload: TensorScoreRequest
): Promise<TensorScoreResponse | null> {
  try {
    const res = await fetch('/api/tensor-loop/score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as TensorScoreResponse;
  } catch {
    return null;
  }
}

export async function recordTensorOutcomeApi(
  payload: TensorOutcomeRequest
): Promise<{ ok: boolean; retrained: boolean; state: TensorLoopStateResponse } | null> {
  try {
    const res = await fetch('/api/tensor-loop/outcome', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function triggerTensorLoopRetrain(): Promise<TensorLoopStateResponse | null> {
  try {
    const res = await fetch('/api/tensor-loop/retrain', {
      method: 'POST',
    });
    if (!res.ok) return null;
    return (await res.json()) as TensorLoopStateResponse;
  } catch {
    return null;
  }
}

export function downloadTensorLoopExport(format: 'csv' | 'json'): void {
  const url = `/api/tensor-loop/export?format=${format}`;
  const link = document.createElement('a');
  link.href = url;
  link.download = `omega_tensor_loop.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
