/**
 * @file Hybrid AI orchestrator for YearLens Studio.
 * Offline-first deterministic engines always run; an optional Google Gemini
 * connector enhances answers, reflection narrative, and story polish when the
 * user supplies an API key. The key lives strictly in module/page memory and
 * is never written to localStorage, sessionStorage, cookies, or exported data.
 */

import { GEMINI, PROMPTS } from './constants.js';
import { sanitizeString, sanitizeNumber, isEntryPrivate } from './security.js';
import { answerQuestion as offlineAnswerQuestion, resolveInsights } from './qa-engine.js';
import { analyzeYear } from './reflection-engine.js';

/** In-memory API key. Never persisted. @type {string} */
let memoryApiKey = '';

/** Active Gemini model. @type {string} */
let activeModel = GEMINI.DEFAULT_MODEL;

/**
 * @typedef {object} AIStatus
 * @property {boolean} keyConfigured True when a key is held in memory.
 * @property {string} maskedKey Masked key preview (never the full key).
 * @property {string} model Active model ID.
 * @property {'offline'|'hybrid'} mode Current operating mode.
 * @property {boolean} memoryOnly Always true.
 */

/**
 * Store the Gemini API key in page memory only.
 * @param {unknown} key API key.
 * @returns {{ ok: boolean, error: string|null }} Result.
 */
export function setApiKey(key) {
  const clean = sanitizeString(key, 200).replace(/\s+/g, '');
  if (!clean || clean.length < 8) {
    return { ok: false, error: 'API key looks empty or too short.' };
  }
  memoryApiKey = clean;
  return { ok: true, error: null };
}

/**
 * Remove the API key from memory.
 * @returns {void}
 */
export function clearApiKey() {
  memoryApiKey = '';
}

/**
 * Whether an API key is held in memory.
 * @returns {boolean} True if configured.
 */
export function hasApiKey() {
  return memoryApiKey.length > 0;
}

/**
 * Masked key preview for status display.
 * @returns {string} e.g. `••••1234` or ''.
 */
export function getMaskedApiKey() {
  if (!memoryApiKey) return '';
  return `••••${memoryApiKey.slice(-4)}`;
}

/**
 * Set the Gemini model ID (rejects unsafe characters).
 * @param {unknown} model Model ID.
 * @returns {{ ok: boolean, model: string, error: string|null }} Result.
 */
export function setModel(model) {
  const clean = sanitizeString(model, 80);
  if (!/^[a-zA-Z0-9._-]+$/.test(clean)) {
    return { ok: false, model: activeModel, error: 'Invalid model ID.' };
  }
  activeModel = clean;
  return { ok: true, model: activeModel, error: null };
}

/**
 * Current AI status.
 * @returns {AIStatus} Status.
 */
export function getAIStatus() {
  return {
    keyConfigured: hasApiKey(),
    maskedKey: getMaskedApiKey(),
    model: activeModel,
    mode: hasApiKey() ? 'hybrid' : 'offline',
    memoryOnly: true,
  };
}

/**
 * Build a compact, privacy-filtered evidence digest for prompting.
 * Private entries are excluded unless explicitly included by caller.
 * @param {Array<Record<string, any>>} entries Evidence entries.
 * @param {object} [options] Options.
 * @param {boolean} [options.includePrivate=false] Include private entries.
 * @param {Record<string, any>} [options.privacy] Privacy config.
 * @param {number} [options.limit=60] Max entries.
 * @returns {string} Digest text.
 */
export function buildEvidenceDigest(entries, options = {}) {
  const { includePrivate = false, privacy = {}, limit = 60 } = options;
  const list = (Array.isArray(entries) ? entries : [])
    .filter((e) => includePrivate || !isEntryPrivate(e, privacy))
    .slice(0, limit);
  if (list.length === 0) return '(no entries available)';
  return list.map((e) => {
    const date = e.date || e.monthLabel || 'undated';
    const hours = e.hours ? ` | hours:${e.hours}` : '';
    const amount = e.amount ? ` | amount:${e.amount}` : '';
    const polarity = e.sentiment?.polarity ? ` | tone:${e.sentiment.polarity}/${e.sentiment.energy || 'medium'}` : '';
    const tags = Array.isArray(e.tags) && e.tags.length ? ` | tags:${e.tags.join(',')}` : '';
    return `[${e.id}] ${date} | ${e.category || 'other'}${hours}${amount}${polarity}${tags} | ${sanitizeString(e.text, 160)}`;
  }).join('\n');
}

/**
 * Low-level Gemini call. Never throws; returns offline error result on failure.
 * @param {string} prompt User prompt text.
 * @param {object} [options] Options.
 * @param {string} [options.system] System instruction override.
 * @param {number} [options.temperature=0.3] Temperature.
 * @param {number} [options.timeoutMs] Timeout.
 * @param {number} [options.maxOutputTokens] Max tokens.
 * @returns {Promise<{ ok: boolean, text: string, error: string|null, mode: 'gemini'|'offline' }>} Result.
 */
export async function queryGemini(prompt, options = {}) {
  if (!memoryApiKey) {
    return { ok: false, text: '', error: 'No API key in memory; using offline engine.', mode: 'offline' };
  }
  if (typeof globalThis.fetch !== 'function') {
    return { ok: false, text: '', error: 'Fetch API unavailable; using offline engine.', mode: 'offline' };
  }
  if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator && globalThis.navigator.onLine === false) {
    return { ok: false, text: '', error: 'Device is offline; using offline engine.', mode: 'offline' };
  }

  const timeoutMs = sanitizeNumber(options.timeoutMs, { min: 1000, max: 60000, fallback: GEMINI.TIMEOUT_MS, decimals: 0 });
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const url = `${GEMINI.ENDPOINT}/${encodeURIComponent(activeModel)}:generateContent`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: sanitizeString(prompt, 20000) }] }],
    systemInstruction: { parts: [{ text: sanitizeString(options.system || PROMPTS.system(), 4000) }] },
    generationConfig: {
      temperature: sanitizeNumber(options.temperature, { min: 0, max: 1, fallback: 0.3, decimals: 2 }),
      maxOutputTokens: sanitizeNumber(options.maxOutputTokens, { min: 64, max: 4096, fallback: GEMINI.MAX_OUTPUT_TOKENS, decimals: 0 }),
    },
  };

  try {
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': memoryApiKey,
      },
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
      return { ok: false, text: '', error: `Gemini request failed (HTTP ${response.status}); using offline engine.`, mode: 'offline' };
    }
    const data = await response.json();
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('').trim() : '';
    if (!text) {
      return { ok: false, text: '', error: 'Gemini returned no text; using offline engine.', mode: 'offline' };
    }
    return { ok: true, text: sanitizeString(text, 12000), error: null, mode: 'gemini' };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      text: '',
      error: aborted ? 'Gemini request timed out; using offline engine.' : 'Gemini request failed; using offline engine.',
      mode: 'offline',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Answer a year question with offline heuristic first and optional Gemini polish.
 * Falls back cleanly to the offline answer on any error.
 * @param {string} question User question.
 * @param {Record<string, any>} [context] QA context (entries, insights, reflection, challenges, plan, privacy).
 * @param {object} [options] Options.
 * @param {boolean} [options.sendPrivate=false] Allow sending private entries to Gemini.
 * @returns {Promise<Record<string, any>>} Answer with `mode` and `aiUsed` fields.
 */
export async function askQuestion(question, context = {}, options = {}) {
  const offline = offlineAnswerQuestion(question, context);
  if (!hasApiKey()) {
    return { ...offline, mode: 'offline', aiUsed: false, fallbackReason: null };
  }
  const digest = buildEvidenceDigest(context.entries || [], {
    includePrivate: options.sendPrivate === true,
    privacy: context.privacy || {},
    limit: 60,
  });
  const result = await queryGemini(PROMPTS.qa(sanitizeString(question, 500), digest));
  if (!result.ok) {
    return { ...offline, mode: 'offline', aiUsed: false, fallbackReason: result.error };
  }
  return {
    ...offline,
    answer: result.text,
    offlineAnswer: offline.answer,
    mode: 'gemini',
    aiUsed: true,
    fallbackReason: null,
  };
}

/**
 * Generate an optional AI narrative to accompany deterministic reflection insights.
 * @param {Array<Record<string, any>>} entries Evidence entries.
 * @param {Record<string, any>|null} [reflection] Precomputed reflection report.
 * @param {object} [options] Options.
 * @param {boolean} [options.sendPrivate=false] Include private entries in digest.
 * @param {Record<string, any>} [options.privacy] Privacy config.
 * @returns {Promise<{ ok: boolean, mode: 'gemini'|'offline', narrative: string, error: string|null }>} Result.
 */
export async function enhanceReflectionNarrative(entries, reflection = null, options = {}) {
  const report = reflection || analyzeYear(entries || [], { includePrivate: options.sendPrivate === true });
  if (!hasApiKey()) {
    return { ok: false, mode: 'offline', narrative: '', error: 'No API key in memory; using offline insights.' };
  }
  const digest = buildEvidenceDigest(entries || [], {
    includePrivate: options.sendPrivate === true,
    privacy: options.privacy || {},
    limit: 60,
  });
  const keyPoints = (report.insights || []).slice(0, 6)
    .map((ins) => `${ins.title} [${ins.confidence}; ${ (ins.evidenceIds || []).join(', ')}]`)
    .join('\n');
  const prompt = `${PROMPTS.reflection(digest)}\n\nOFFLINE INSIGHTS (do not contradict or invent beyond evidence):\n${keyPoints}`;
  const result = await queryGemini(prompt);
  return {
    ok: result.ok,
    mode: result.mode,
    narrative: result.ok ? result.text : '',
    error: result.error,
  };
}

/**
 * Optionally polish an already privacy-filtered story. Only the shareable
 * Markdown is sent; private entries are never included.
 * @param {{ markdown?: string, title?: string }} story Privacy-filtered story.
 * @returns {Promise<{ ok: boolean, mode: 'gemini'|'offline', markdown: string, error: string|null }>} Result.
 */
export async function polishStory(story) {
  const original = sanitizeString(story?.markdown, 16000);
  if (!original) {
    return { ok: false, mode: 'offline', markdown: '', error: 'No story to polish.' };
  }
  if (!hasApiKey()) {
    return { ok: false, mode: 'offline', markdown: original, error: 'No API key in memory; using local story.' };
  }
  const result = await queryGemini(PROMPTS.story(original));
  if (!result.ok) {
    return { ok: false, mode: 'offline', markdown: original, error: result.error };
  }
  return { ok: true, mode: 'gemini', markdown: result.text, error: null };
}

/**
 * Resolve insights with challenges and optionally produce a short AI synthesis.
 * Always returns the deterministic synthesis so the UI stays responsive offline.
 * @param {Array<Record<string, any>>} insights Insights.
 * @param {Record<string, any>} [challenges] Challenge state.
 * @returns {{ resolved: Array<Record<string, any>>, mode: 'offline' }} Resolved insights.
 */
export function resolveWithAIStatus(insights, challenges = {}) {
  return { resolved: resolveInsights(insights, challenges), mode: 'offline' };
}
