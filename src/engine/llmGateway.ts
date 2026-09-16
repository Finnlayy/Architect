/**
 * Minimal LLM gateway for the TradingAgents-inspired modules.
 *
 * Uses the Vercel AI SDK (`ai`) with the project's AI_GATEWAY_API_KEY
 * (model ids like `openai/gpt-5.5` or `google/gemini-3-flash` route through
 * the gateway). If no key is configured or the call fails (offline, rate
 * limit, timeout), callers receive `null` and must fall back to
 * deterministic heuristics — never crash, never block the engine.
 */

import { generateText } from 'ai';

const DEFAULT_MODEL = process.env.TRADINGAGENTS_LLM_MODEL || 'openai/gpt-5.5';
const TIMEOUT_MS = Number(process.env.TRADINGAGENTS_LLM_TIMEOUT_MS || 20000);

export interface LlmResult {
  text: string;
  model: string;
}

export function llmAvailable(): boolean {
  return Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN);
}

/**
 * Fire a single-shot prompt. Returns null on any failure so the caller
 * can degrade to heuristics. Never throws.
 */
export async function generateLlmText(prompt: string, model = DEFAULT_MODEL): Promise<LlmResult | null> {
  if (!llmAvailable()) return null;
  try {
    const { text } = await Promise.race([
      generateText({ model, prompt }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('llm-timeout')), TIMEOUT_MS)
      ),
    ]);
    if (!text || !text.trim()) return null;
    return { text: text.trim(), model };
  } catch (err: any) {
    console.warn('[LLM] call failed, using fallback:', err?.message || err);
    return null;
  }
}

/**
 * Ask for strict JSON. Returns null on parse failure.
 */
export async function generateLlmJson<T>(prompt: string, model = DEFAULT_MODEL): Promise<T | null> {
  const res = await generateLlmText(
    `${prompt}\n\nRespond with a single valid JSON object only. No prose, no markdown fences.`,
    model
  );
  if (!res) return null;
  try {
    const cleaned = res.text.replace(/```json|```/g, '').trim();
    return JSON.parse(cleaned) as T;
  } catch {
    console.warn('[LLM] JSON parse failed, using fallback');
    return null;
  }
}
