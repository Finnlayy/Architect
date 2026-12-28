import { useSyncExternalStore } from 'react';
import type { ChartDrawingObject } from './proChartContracts';

/** Drawings per symbol, shared by every mounted chart and kept in localStorage. */

const KEY = 'omega_chart_drawings_v1';
const EMPTY: ChartDrawingObject[] = [];

type Store = Record<string, ChartDrawingObject[]>;
let store: Store | null = null;
const listeners = new Set<() => void>();

const symbolKey = (symbol: string) => symbol.trim().toUpperCase();

const isDrawing = (d: any): d is ChartDrawingObject =>
  typeof d?.id === 'string' &&
  typeof d.toolId === 'string' &&
  Array.isArray(d.anchors) &&
  d.anchors.every((a: any) => Number.isFinite(a?.timeSec) && Number.isFinite(a?.price));

function read(): Store {
  const out: Store = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const [symbol, list] of Object.entries(raw || {})) {
      if (Array.isArray(list)) out[symbol] = list.filter(isDrawing);
    }
  } catch {
    // unreadable storage: start empty
  }
  return out;
}

export function getDrawings(symbol: string): ChartDrawingObject[] {
  store ??= read();
  return store[symbolKey(symbol)] ?? EMPTY;
}

export function setDrawings(symbol: string, next: (old: ChartDrawingObject[]) => ChartDrawingObject[]): void {
  const old = getDrawings(symbol);
  const list = next(old);
  if (list === old) return;
  store = { ...store, [symbolKey(symbol)]: list };
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch (err) {
    console.warn('[Zeichnungen] Speichern nicht möglich, sie bleiben nur bis zum Neuladen:', err);
  }
  listeners.forEach((l) => l());
}

export function subscribeDrawings(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Another browser tab changed the drawings
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    store = read();
    listeners.forEach((l) => l());
  });
}

export const useDrawings = (symbol: string): ChartDrawingObject[] =>
  useSyncExternalStore(subscribeDrawings, () => getDrawings(symbol));
