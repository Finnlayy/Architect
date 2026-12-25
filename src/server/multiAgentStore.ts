import fs from 'fs';
import path from 'path';
import {
  AgentLessonRule,
  DualLoopPaperExecutionRecord,
  LeadLagPairSnapshot,
  LeadLagWatcherStatus,
  MissedOpportunityAudit,
  MultiAgentDualLoopConfig,
  MultiAgentDualLoopState,
  NewsDebateDecision,
} from '../types/terminal';

const STORE_FILE_PATH = path.resolve(process.cwd(), '.omega_multi_agent_store.json');

const MAX_DEBATES = 30;
const MAX_AUDITS = 50;
const MAX_LESSONS = 40;
const MAX_EXECUTIONS = 40;
const MAX_COOLDOWNS = 80;

export const DEFAULT_DUAL_LOOP_CONFIG: MultiAgentDualLoopConfig = {
  autoDebateOnNews: false,
  autoExecuteJudge: false,
  fastTrackGlobalArmed: false,
  minJudgeConfidence: 0.70,
  maxRiskPctPerTrade: 2.0,
  cooldownSecPerSymbol: 180,
  leadLagSpikeThresholdPct: 0.35,
  leadLagWindowSec: 20,
  maxPionexFollowPct: 0.15,
  pionexTakerFeePct: 0.10,
  ccxtTakerFeePct: 0.10,
  slippageEstPct: 0.06,
  autoSpeakDebate: false,
};

interface PersistedMultiAgentStore {
  config: MultiAgentDualLoopConfig;
  lessons: AgentLessonRule[];
  missedOpportunities: MissedOpportunityAudit[];
  debateHistory: NewsDebateDecision[];
  executions: DualLoopPaperExecutionRecord[];
}

let inMemoryStore: PersistedMultiAgentStore | null = null;
let liveLeadLagPairs: LeadLagPairSnapshot[] = [];
let watcherStatus: LeadLagWatcherStatus = {
  running: false,
  activeVenues: [],
  venueErrors: {},
  lastPollAt: null,
  pollLatencyMs: 0,
  pollCount: 0,
  spotCount: 0,
  perpCount: 0,
};

const symbolCooldownMap = new Map<string, number>();

function clampConfig(raw?: Partial<MultiAgentDualLoopConfig>): MultiAgentDualLoopConfig {
  const base = { ...DEFAULT_DUAL_LOOP_CONFIG };
  if (!raw || typeof raw !== 'object') return base;

  if (typeof raw.autoDebateOnNews === 'boolean') base.autoDebateOnNews = raw.autoDebateOnNews;
  if (typeof raw.autoExecuteJudge === 'boolean') base.autoExecuteJudge = raw.autoExecuteJudge;
  if (typeof raw.fastTrackGlobalArmed === 'boolean') {
    base.fastTrackGlobalArmed = raw.fastTrackGlobalArmed;
  }
  if (typeof raw.autoSpeakDebate === 'boolean') base.autoSpeakDebate = raw.autoSpeakDebate;

  if (typeof raw.minJudgeConfidence === 'number' && Number.isFinite(raw.minJudgeConfidence)) {
    base.minJudgeConfidence = Math.max(0.5, Math.min(0.95, Number(raw.minJudgeConfidence.toFixed(2))));
  }
  if (typeof raw.maxRiskPctPerTrade === 'number' && Number.isFinite(raw.maxRiskPctPerTrade)) {
    base.maxRiskPctPerTrade = Math.max(1, Math.min(10, Number(raw.maxRiskPctPerTrade.toFixed(1))));
  }
  if (typeof raw.cooldownSecPerSymbol === 'number' && Number.isFinite(raw.cooldownSecPerSymbol)) {
    base.cooldownSecPerSymbol = Math.max(30, Math.min(3600, Math.round(raw.cooldownSecPerSymbol)));
  }
  if (
    typeof raw.leadLagSpikeThresholdPct === 'number' &&
    Number.isFinite(raw.leadLagSpikeThresholdPct)
  ) {
    base.leadLagSpikeThresholdPct = Math.max(
      0.15,
      Math.min(3.0, Number(raw.leadLagSpikeThresholdPct.toFixed(2)))
    );
  }
  if (typeof raw.leadLagWindowSec === 'number' && Number.isFinite(raw.leadLagWindowSec)) {
    base.leadLagWindowSec = Math.max(5, Math.min(60, Math.round(raw.leadLagWindowSec)));
  }
  if (typeof raw.maxPionexFollowPct === 'number' && Number.isFinite(raw.maxPionexFollowPct)) {
    base.maxPionexFollowPct = Math.max(
      0.05,
      Math.min(1.0, Number(raw.maxPionexFollowPct.toFixed(2)))
    );
  }
  if (typeof raw.pionexTakerFeePct === 'number' && Number.isFinite(raw.pionexTakerFeePct)) {
    base.pionexTakerFeePct = Math.max(0.01, Math.min(0.5, Number(raw.pionexTakerFeePct.toFixed(3))));
  }
  if (typeof raw.ccxtTakerFeePct === 'number' && Number.isFinite(raw.ccxtTakerFeePct)) {
    base.ccxtTakerFeePct = Math.max(0.01, Math.min(0.5, Number(raw.ccxtTakerFeePct.toFixed(3))));
  }
  if (typeof raw.slippageEstPct === 'number' && Number.isFinite(raw.slippageEstPct)) {
    base.slippageEstPct = Math.max(0.0, Math.min(0.5, Number(raw.slippageEstPct.toFixed(3))));
  }

  return base;
}

function loadStore(): PersistedMultiAgentStore {
  if (inMemoryStore) return inMemoryStore;

  try {
    if (fs.existsSync(STORE_FILE_PATH)) {
      const raw = fs.readFileSync(STORE_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedMultiAgentStore>;
      inMemoryStore = {
        config: clampConfig(parsed.config),
        lessons: Array.isArray(parsed.lessons) ? parsed.lessons.slice(0, MAX_LESSONS) : [],
        missedOpportunities: Array.isArray(parsed.missedOpportunities)
          ? parsed.missedOpportunities.slice(0, MAX_AUDITS)
          : [],
        debateHistory: Array.isArray(parsed.debateHistory)
          ? parsed.debateHistory.slice(0, MAX_DEBATES)
          : [],
        executions: Array.isArray(parsed.executions)
          ? parsed.executions.slice(0, MAX_EXECUTIONS)
          : [],
      };
      return inMemoryStore;
    }
  } catch {
    // Fallback to clean store
  }

  inMemoryStore = {
    config: { ...DEFAULT_DUAL_LOOP_CONFIG },
    lessons: [],
    missedOpportunities: [],
    debateHistory: [],
    executions: [],
  };
  saveStore();
  return inMemoryStore;
}

function saveStore(): void {
  if (!inMemoryStore) return;
  try {
    fs.writeFileSync(STORE_FILE_PATH, JSON.stringify(inMemoryStore, null, 2), 'utf-8');
  } catch {
    // Non-fatal in ephemeral FS
  }
}

export function getDualLoopConfig(): MultiAgentDualLoopConfig {
  return { ...loadStore().config };
}

export function updateDualLoopConfig(
  patch: Partial<MultiAgentDualLoopConfig>
): MultiAgentDualLoopConfig {
  const store = loadStore();
  store.config = clampConfig({ ...store.config, ...patch });
  saveStore();
  return { ...store.config };
}

export function getLessonsMemory(): AgentLessonRule[] {
  return [...loadStore().lessons];
}

export function saveLessonRule(rule: AgentLessonRule): AgentLessonRule {
  const store = loadStore();
  const normalizedTitle = rule.title.trim().toLowerCase();
  const existingIdx = store.lessons.findIndex(
    (l) => l.id === rule.id || (normalizedTitle.length > 8 && l.title.trim().toLowerCase() === normalizedTitle)
  );

  if (existingIdx >= 0) {
    const prev = store.lessons[existingIdx];
    const updated: AgentLessonRule = {
      ...rule,
      id: prev.id,
      createdAt: prev.createdAt,
      updatedAt: Date.now(),
      armed: prev.armed, // preserve user toggle state on auto-update
      hitCount: prev.hitCount,
      lastTriggeredAt: prev.lastTriggeredAt,
    };
    store.lessons[existingIdx] = updated;
    saveStore();
    return updated;
  }

  store.lessons.unshift(rule);
  if (store.lessons.length > MAX_LESSONS) {
    store.lessons.length = MAX_LESSONS;
  }
  saveStore();
  return rule;
}

export function toggleLessonArmed(lessonId: string, armed?: boolean): AgentLessonRule | null {
  const store = loadStore();
  const target = store.lessons.find((l) => l.id === lessonId);
  if (!target) return null;
  target.armed = typeof armed === 'boolean' ? armed : !target.armed;
  target.updatedAt = Date.now();
  saveStore();
  return { ...target };
}

export function deleteLessonRule(lessonId: string): boolean {
  const store = loadStore();
  const prevLen = store.lessons.length;
  store.lessons = store.lessons.filter((l) => l.id !== lessonId);
  if (store.lessons.length !== prevLen) {
    saveStore();
    return true;
  }
  return false;
}

export function recordLessonHit(lessonId: string, observedNetEdgePct: number): void {
  const store = loadStore();
  const target = store.lessons.find((l) => l.id === lessonId);
  if (!target) return;
  const prevHits = target.hitCount || 0;
  target.hitCount = prevHits + 1;
  target.lastTriggeredAt = Date.now();
  target.updatedAt = Date.now();
  target.avgNetEdgePct = Number(
    (((target.avgNetEdgePct || 0) * prevHits + observedNetEdgePct) / (prevHits + 1)).toFixed(3)
  );
  saveStore();
}

export function recordMissedOpportunityAudit(audit: MissedOpportunityAudit): void {
  const store = loadStore();
  store.missedOpportunities.unshift(audit);
  if (store.missedOpportunities.length > MAX_AUDITS) {
    store.missedOpportunities.length = MAX_AUDITS;
  }
  saveStore();
}

export function recordNewsDebateDecision(decision: NewsDebateDecision): void {
  const store = loadStore();
  store.debateHistory.unshift(decision);
  if (store.debateHistory.length > MAX_DEBATES) {
    store.debateHistory.length = MAX_DEBATES;
  }
  saveStore();
}

export function updateDebateExecutionRecord(
  decisionId: string,
  executionRecord: DualLoopPaperExecutionRecord
): void {
  const store = loadStore();
  const found = store.debateHistory.find((d) => d.id === decisionId);
  if (found) {
    found.executionRecord = executionRecord;
  }
  recordDualLoopExecution(executionRecord);
  saveStore();
}

export function recordDualLoopExecution(record: DualLoopPaperExecutionRecord): void {
  const store = loadStore();
  if (record.status === 'EXECUTED') {
    symbolCooldownMap.set(record.symbol.toUpperCase().trim(), record.timestamp);
    while (symbolCooldownMap.size > MAX_COOLDOWNS) {
      const oldest = symbolCooldownMap.keys().next().value;
      if (!oldest) break;
      symbolCooldownMap.delete(oldest);
    }
  }
  store.executions.unshift(record);
  if (store.executions.length > MAX_EXECUTIONS) {
    store.executions.length = MAX_EXECUTIONS;
  }
  saveStore();
}

export function canExecuteDualLoopSymbol(symbol: string): {
  allowed: boolean;
  remainingSec: number;
} {
  const cfg = getDualLoopConfig();
  const key = symbol.toUpperCase().trim();
  const lastTs = symbolCooldownMap.get(key) || 0;
  const elapsedSec = Math.floor((Date.now() - lastTs) / 1000);
  if (elapsedSec < cfg.cooldownSecPerSymbol) {
    return {
      allowed: false,
      remainingSec: cfg.cooldownSecPerSymbol - elapsedSec,
    };
  }
  return { allowed: true, remainingSec: 0 };
}

export function setLiveLeadLagSnapshots(
  snapshots: LeadLagPairSnapshot[],
  status: LeadLagWatcherStatus
): void {
  liveLeadLagPairs = snapshots;
  watcherStatus = status;
}

export function getLiveLeadLagSnapshots(): LeadLagPairSnapshot[] {
  return [...liveLeadLagPairs];
}

export function getDualLoopWatcherStatus(): LeadLagWatcherStatus {
  return { ...watcherStatus };
}

export function getMultiAgentDualLoopState(): MultiAgentDualLoopState {
  const store = loadStore();
  return {
    latestDebate: store.debateHistory[0] || null,
    debateHistory: [...store.debateHistory],
    leadLagPairs: [...liveLeadLagPairs],
    missedOpportunities: [...store.missedOpportunities],
    lessons: [...store.lessons],
    executions: [...store.executions],
    config: { ...store.config },
    watcherStatus: { ...watcherStatus },
  };
}

export function pruneMultiAgentMemory(aggressive = false): number {
  const store = loadStore();
  let removed = 0;
  const debCap = aggressive ? 12 : MAX_DEBATES;
  if (store.debateHistory.length > debCap) {
    removed += store.debateHistory.length - debCap;
    store.debateHistory.length = debCap;
  }
  const audCap = aggressive ? 20 : MAX_AUDITS;
  if (store.missedOpportunities.length > audCap) {
    removed += store.missedOpportunities.length - audCap;
    store.missedOpportunities.length = audCap;
  }
  const execCap = aggressive ? 15 : MAX_EXECUTIONS;
  if (store.executions.length > execCap) {
    removed += store.executions.length - execCap;
    store.executions.length = execCap;
  }
  const cdCap = aggressive ? 25 : MAX_COOLDOWNS;
  while (symbolCooldownMap.size > cdCap) {
    const oldest = symbolCooldownMap.keys().next().value;
    if (!oldest) break;
    symbolCooldownMap.delete(oldest);
    removed++;
  }
  if (removed > 0) saveStore();
  return removed;
}
