import type { ChartRuleSpecV1 } from './chartRuleEngine';

export interface SavedChartRuleEntry {
  id: string;
  name: string;
  versionHash: string;
  parentId: string | null;
  savedAtMs: number;
  spec: ChartRuleSpecV1;
  pineV6: string;
}

const STORAGE_KEY = 'omega_chart_rule_library_v1';
const MAX_SAVED_VERSIONS = 40;

export function loadSavedChartRules(): SavedChartRuleEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is SavedChartRuleEntry =>
        Boolean(x && typeof x.id === 'string' && x.spec?.schema === 'chart-rule/1')
    );
  } catch {
    return [];
  }
}

export function saveChartRuleVersion(entry: Omit<SavedChartRuleEntry, 'id' | 'savedAtMs'>): SavedChartRuleEntry[] {
  const existing = loadSavedChartRules();
  const nextItem: SavedChartRuleEntry = {
    ...entry,
    id: `crv_${Date.now().toString(36)}_${entry.versionHash.slice(0, 6)}`,
    savedAtMs: Date.now(),
  };
  const next = [nextItem, ...existing].slice(0, MAX_SAVED_VERSIONS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function deleteChartRuleVersion(id: string): SavedChartRuleEntry[] {
  const next = loadSavedChartRules().filter((item) => item.id !== id);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
