import fs from 'fs';
import path from 'path';

/**
 * Keeps every Gemini request of the server inside the free tier.
 * All Google clients of the app go through global fetch, so one gate covers them:
 * only models with a free tier pass, each with a cap per minute and per Pacific day.
 * Google publishes no fixed free limits per model, so the default cap is the lowest one users report (20 per day).
 * A project with billing enabled is charged from the first request; only a key without billing is always free.
 */
const GEMINI_HOST = 'generativelanguage.googleapis.com';
const STORE_PATH = path.resolve(process.cwd(), '.omega_gemini_usage.json');
const PER_DAY = Math.max(0, Number(process.env.GEMINI_FREE_REQUESTS_PER_DAY ?? 20) || 0);
const PER_MINUTE = Math.max(0, Number(process.env.GEMINI_FREE_REQUESTS_PER_MINUTE ?? 4) || 0);

const FREE_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-decision-2',
  'gemini-3.8-flash',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-3.5-transcribe',
]);

interface Usage {
  day: string;
  counts: Record<string, number>;
}

const pacificDay = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());

let usage: Usage | null = null;
let paidKeyDetected = false;
const recentByModel = new Map<string, number[]>();

function currentUsage(): Usage {
  if (!usage) {
    try {
      const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      if (typeof raw?.day === 'string' && raw.counts) usage = { day: raw.day, counts: raw.counts };
    } catch {
      // first start: nothing used yet
    }
  }
  const day = pacificDay();
  if (usage?.day !== day) usage = { day, counts: {} };
  return usage!;
}

function saveUsage(): void {
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(usage));
  } catch (err: any) {
    console.warn('[Gemini Free-Tier] Zähler nicht gespeichert:', err?.message || err);
  }
}

function blocked(message: string): Response {
  console.warn(`[Gemini Free-Tier] ${message}`);
  return new Response(
    JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message } }),
    { status: 429, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' } }
  );
}

async function requestedModel(url: string, input: any, init?: RequestInit): Promise<string> {
  const fromUrl = /\/models\/([^:/?]+)/.exec(url)?.[1];
  if (fromUrl) return decodeURIComponent(fromUrl);
  try {
    const body = init?.body ?? (input instanceof Request ? await input.clone().text() : '');
    return String(JSON.parse(String(body)).model || '').replace(/^models\//, '');
  } catch {
    return '';
  }
}

export function installGeminiFreeTierGuard(): void {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input: any, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes(GEMINI_HOST)) return realFetch(input, init);
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method === 'GET') return realFetch(input, init);

    const model = await requestedModel(url, input, init);
    if (paidKeyDetected) return blocked('Gemini-Key gehört zu einem Projekt mit Abrechnung, Anfrage gestoppt.');
    if (!FREE_MODELS.has(model)) return blocked(`"${model || 'unbekannt'}" gibt es nicht im Free-Tier.`);

    const u = currentUsage();
    const now = Date.now();
    const recent = (recentByModel.get(model) || []).filter((t) => now - t < 60_000);
    if ((u.counts[model] || 0) >= PER_DAY) {
      return blocked(`Tageslimit für ${model} erreicht (${PER_DAY}), weiter ab Mitternacht Pazifikzeit.`);
    }
    if (recent.length >= PER_MINUTE) {
      return blocked(`Minutenlimit für ${model} erreicht (${PER_MINUTE}).`);
    }
    recentByModel.set(model, [...recent, now]);
    u.counts[model] = (u.counts[model] || 0) + 1;
    saveUsage();

    const res = await realFetch(input, init);
    if (res.status === 429) {
      const quotaIds = (await res.clone().text()).match(/"quotaId"\s*:\s*"[^"]+"/g) || [];
      if (quotaIds.length && !quotaIds.some((q) => /free/i.test(q))) paidKeyDetected = true;
      if (quotaIds.some((q) => /perday/i.test(q))) {
        currentUsage().counts[model] = PER_DAY;
        saveUsage();
      }
    }
    return res;
  };
}
