/**
 * @file Workspace persistence and JSON import/export for YearLens Studio.
 * Persists workspace data to localStorage only. NEVER stores API keys or secrets.
 */

import { WORKSPACE_VERSION } from './constants.js';
import { safeClone, sanitizeString } from './security.js';

/** Storage key for the workspace document. */
export const STORAGE_KEY = 'yearlens.workspace.v1';

/** Keys that must never be persisted. @type {readonly string[]} */
export const FORBIDDEN_KEY_PATTERN = Object.freeze([
  'apikey', 'api_key', 'api-key', 'geminiKey', 'gemini_key', 'secret', 'token', 'password',
]);

/**
 * @typedef {object} WorkspaceState
 * @property {number} version Schema version.
 * @property {object[]} entries Parsed evidence entries.
 * @property {object[]} rawRows Original raw rows.
 * @property {object[]} insights Reflection insights.
 * @property {object} challenges Challenge/reshape state keyed by insight ID.
 * @property {object|null} plan Next-year plan.
 * @property {object} privacy Privacy settings (tags, keywords, IDs).
 * @property {string} datasetLabel Active dataset label.
 * @property {number} updatedAt Epoch ms.
 */

/**
 * Check whether a key name looks like a secret.
 * @param {string} key Property key.
 * @returns {boolean} True if forbidden.
 */
export function isForbiddenKey(key) {
  const lower = String(key).toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return FORBIDDEN_KEY_PATTERN.some((p) => lower.includes(p.toLowerCase().replace(/[^a-z0-9_-]/g, '')));
}

/**
 * Recursively strip forbidden secret-like keys from a value.
 * @param {unknown} value Any value.
 * @returns {unknown} Sanitized clone.
 */
export function stripSecrets(value) {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (isForbiddenKey(key)) continue;
      out[key] = stripSecrets(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Create an empty workspace state.
 * @returns {WorkspaceState} Fresh state.
 */
export function createEmptyWorkspace() {
  return {
    version: WORKSPACE_VERSION,
    entries: [],
    rawRows: [],
    insights: [],
    challenges: {},
    plan: null,
    privacy: { privateTags: ['private'], privateKeywords: [], privateIds: [] },
    datasetLabel: '',
    updatedAt: Date.now(),
  };
}

/**
 * Validate and normalize a workspace object.
 * @param {unknown} candidate Untrusted object.
 * @returns {WorkspaceState} Normalized workspace.
 */
export function normalizeWorkspace(candidate) {
  const base = createEmptyWorkspace();
  if (!candidate || typeof candidate !== 'object') return base;
  const src = /** @type {Record<string, unknown>} */ (candidate);
  const privacySrc = src.privacy && typeof src.privacy === 'object' ? /** @type {Record<string, unknown>} */ (src.privacy) : {};
  const privacy = {
    privateTags: normalizeStringArray(privacySrc.privateTags, ['private']),
    privateKeywords: normalizeStringArray(privacySrc.privateKeywords, []),
    privateIds: normalizeStringArray(privacySrc.privateIds, []),
  };
  return {
    version: WORKSPACE_VERSION,
    entries: Array.isArray(src.entries) ? /** @type {object[]} */ (stripSecrets(src.entries)) : [],
    rawRows: Array.isArray(src.rawRows) ? /** @type {object[]} */ (stripSecrets(src.rawRows)) : [],
    insights: Array.isArray(src.insights) ? /** @type {object[]} */ (stripSecrets(src.insights)) : [],
    challenges: src.challenges && typeof src.challenges === 'object'
      ? /** @type {object} */ (stripSecrets(src.challenges))
      : {},
    plan: src.plan && typeof src.plan === 'object' ? /** @type {object} */ (stripSecrets(src.plan)) : null,
    privacy,
    datasetLabel: sanitizeString(src.datasetLabel, 120),
    updatedAt: Number.isFinite(src.updatedAt) ? Number(src.updatedAt) : Date.now(),
  };
}

/**
 * Normalize a string array.
 * @param {unknown} value Candidate array.
 * @param {string[]} fallback Fallback.
 * @returns {string[]} Clean string array.
 */
function normalizeStringArray(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  return value.map((v) => sanitizeString(v, 80)).filter(Boolean).slice(0, 100);
}

/**
 * Detect whether localStorage is usable.
 * @returns {boolean} True if available.
 */
export function isStorageAvailable() {
  try {
    return typeof globalThis.localStorage !== 'undefined'
      && typeof globalThis.localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

/**
 * Load the workspace from localStorage.
 * @param {Storage} [storage] Optional storage override (e.g., in tests).
 * @returns {{ ok: boolean, workspace: WorkspaceState, error: string|null }} Load result.
 */
export function loadWorkspace(storage) {
  const store = storage || (isStorageAvailable() ? globalThis.localStorage : null);
  if (!store) return { ok: false, workspace: createEmptyWorkspace(), error: 'Storage unavailable.' };
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return { ok: true, workspace: createEmptyWorkspace(), error: null };
    const parsed = JSON.parse(raw);
    // Defensive: strip secrets even if tampered storage was written externally.
    const sanitized = stripSecrets(parsed);
    return { ok: true, workspace: normalizeWorkspace(sanitized), error: null };
  } catch (err) {
    return {
      ok: false,
      workspace: createEmptyWorkspace(),
      error: err instanceof Error ? err.message : 'Failed to load workspace.',
    };
  }
}

/**
 * Save workspace to localStorage. Strips all secret-like keys first.
 * @param {WorkspaceState} workspace Workspace state.
 * @param {Storage} [storage] Optional storage override.
 * @returns {{ ok: boolean, error: string|null }} Save result.
 */
export function saveWorkspace(workspace, storage) {
  const store = storage || (isStorageAvailable() ? globalThis.localStorage : null);
  if (!store) return { ok: false, error: 'Storage unavailable.' };
  try {
    const sanitized = stripSecrets(normalizeWorkspace({ ...workspace, updatedAt: Date.now() }));
    store.setItem(STORAGE_KEY, JSON.stringify(sanitized));
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to save workspace.' };
  }
}

/**
 * Clear persisted workspace.
 * @param {Storage} [storage] Optional storage override.
 * @returns {boolean} True if removed or absent.
 */
export function clearWorkspace(storage) {
  const store = storage || (isStorageAvailable() ? globalThis.localStorage : null);
  if (!store) return false;
  try {
    store.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Export workspace as a pretty-printed JSON string.
 * API keys are never part of workspace state, but secrets are stripped defensively.
 * @param {WorkspaceState} workspace Workspace state.
 * @returns {string} JSON string.
 */
export function exportWorkspaceJSON(workspace) {
  const safe = stripSecrets(normalizeWorkspace(workspace));
  return JSON.stringify(safe, null, 2);
}

/**
 * Import workspace from a JSON string.
 * @param {string} json JSON text.
 * @returns {{ ok: boolean, workspace: WorkspaceState, error: string|null }} Import result.
 */
export function importWorkspaceJSON(json) {
  try {
    const parsed = JSON.parse(String(json ?? ''));
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, workspace: createEmptyWorkspace(), error: 'Workspace JSON must be an object.' };
    }
    return { ok: true, workspace: normalizeWorkspace(stripSecrets(parsed)), error: null };
  } catch (err) {
    return {
      ok: false,
      workspace: createEmptyWorkspace(),
      error: err instanceof Error ? err.message : 'Invalid JSON.',
    };
  }
}

/**
 * Export workspace as a safe JSON filename.
 * @param {string} [label] Dataset label.
 * @returns {string} Filename.
 */
export function suggestExportFilename(label = 'workspace') {
  const slug = sanitizeString(label, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace';
  return `yearlens-${slug}.json`;
}

/**
 * Clone workspace safely for UI state snapshots.
 * @param {WorkspaceState} workspace Workspace.
 * @returns {WorkspaceState} Deep clone.
 */
export function snapshotWorkspace(workspace) {
  return /** @type {WorkspaceState} */ (safeClone(normalizeWorkspace(workspace)));
}
