/**
 * @file YearLens Studio application controller.
 * Owns workspace state, persistence (never API keys), engine orchestration,
 * accessibility init, and reactive re-rendering across all five tabs.
 */
import {
  DEMO_DATASETS, DEFAULT_QUESTIONS, PLANNER_LIMITS, WORKSPACE_VERSION, ingestText, ingestRows,
  detectThinEvidence, analyzeYear, summarizeConfidence, resolveInsights, applyChallenge,
  buildSynthesis, normalizeChallengeState, generatePlan, buildStory, redactionPreview,
  loadWorkspace, saveWorkspace, sanitizeString, sanitizeNumber,
} from './src/index.js';
import { setApiKey, clearApiKey, getAIStatus, askQuestion } from './src/ai.js';
import { cacheElements, initUIEvents } from './src/ui-events.js';
import { initTabs, initDisclosures, initShortcuts, closeDialog, announce } from './src/ui-accessibility.js';
import {
  renderEntriesList, renderEntriesCount, renderThinEvidenceSummary, renderPrivacyAuditPreview,
  renderFeedback, renderConfidenceSummary, renderEvidenceCoverage, renderInsightsSummary,
  renderInsights, renderBlindSpots, renderQASuggestions, renderQAThread, renderChallengeList,
  renderSynthesis, renderPlan, renderStory, renderAIModeBadge, renderKeyStatus,
} from './src/ui-renderers.js';
/** Workspace state (API key intentionally excluded). */
const state = {
  entries: [], rawRows: [], insights: [], reflection: null, thinEvidence: null, challenges: {},
  plan: null, privacy: { privateTags: ['private'], privateKeywords: [], privateIds: [] },
  datasetLabel: '', year: 2024, qaThread: [], story: null,
};
/** @type {Record<string, HTMLElement|null>} */
let els = {};
/** @param {unknown} raw @param {string[]} [fallback] @returns {string[]} Clean list. */
function splitList(raw, fallback = []) {
  const source = Array.isArray(raw) ? raw.join(',') : String(raw ?? '');
  const seen = new Set();
  const out = [];
  for (const part of source.split(/[,;\n]/)) {
    const clean = sanitizeString(part, 80).toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.length ? out.slice(0, 100) : [...fallback];
}
/** @param {{ tags?: string, keywords?: string, ids?: string }} [snapshot] @returns {{ privateTags: string[], privateKeywords: string[], privateIds: string[] }} Privacy config. */
function normalizePrivacy(snapshot = {}) {
  const tags = splitList(snapshot.tags, ['private']);
  if (!tags.includes('private')) tags.unshift('private');
  return { privateTags: tags, privateKeywords: splitList(snapshot.keywords, []), privateIds: splitList(snapshot.ids, []) };
}
/** Persist workspace (never API keys). @returns {void} */
function persist() {
  saveWorkspace({
    version: WORKSPACE_VERSION, entries: state.entries, rawRows: state.rawRows, insights: state.insights,
    challenges: state.challenges, plan: state.plan, privacy: state.privacy,
    datasetLabel: state.datasetLabel, updatedAt: Date.now(),
  });
}
/** Recompute reflection, insights, and thin-evidence report. @returns {void} */
function recompute() {
  state.reflection = analyzeYear(state.entries, { includePrivate: true });
  state.insights = state.reflection.insights || [];
  state.thinEvidence = detectThinEvidence(state.entries);
}
/** @returns {{ resolved: any[], synthesis: ReturnType<typeof buildSynthesis> }} Resolved insights and synthesis. */
function currentSynthesis() {
  const resolved = resolveInsights(state.insights, state.challenges);
  return { resolved, synthesis: buildSynthesis(resolved) };
}
/** @returns {{ effortLimitHoursPerWeek: number, nextYear: number }} Plan control values. */
function readPlanInputs() {
  const defLimit = PLANNER_LIMITS.DEFAULT_EFFORT_LIMIT_HOURS_PER_WEEK;
  const defYear = new Date().getFullYear() + 1;
  return {
    effortLimitHoursPerWeek: sanitizeNumber(els.planEffortLimit ? els.planEffortLimit.value : defLimit, { min: 1, max: 60, fallback: defLimit, decimals: 2 }),
    nextYear: sanitizeNumber(els.planNextYear ? els.planNextYear.value : defYear, { min: 2024, max: 2100, fallback: defYear, decimals: 0 }),
  };
}
/** @returns {{ title: string, narrative: string }} Story meta inputs. */
function readStoryInputs() {
  return { title: els.storyTitle ? els.storyTitle.value : '', narrative: els.storyNarrative ? els.storyNarrative.value : '' };
}
/** Render privacy inputs from state. @returns {void} */
function renderPrivacyInputs() {
  if (els.privacyTags) els.privacyTags.value = state.privacy.privateTags.join(', ');
  if (els.privacyKeywords) els.privacyKeywords.value = state.privacy.privateKeywords.join(', ');
  if (els.privacyIds) els.privacyIds.value = state.privacy.privateIds.join(', ');
}
/** Render tab 4 plan. @returns {void} */
function renderPlanArea() {
  renderPlan({ summary: els.planSummary, buckets: els.planBuckets, quarters: els.planQuarters, guardrails: els.planGuardrails, excluded: els.planExcluded }, state.plan);
}
/** Render tab 5 story. @returns {void} */
function renderStoryArea() {
  renderStory(state.story, { preview: els.storyPreview, markdown: els.storyMarkdown, audit: els.storyAudit });
}
/** Render tab 1 surfaces. @returns {void} */
function renderEntriesArea() {
  renderEntriesList(els.entriesList, state.entries);
  renderEntriesCount(els.entriesCount, state.entries.length);
  renderThinEvidenceSummary(els.thinEvidenceSummary, state.thinEvidence);
  renderPrivacyAuditPreview(els.privacyAuditPreview, redactionPreview(state.entries, state.privacy));
}
/** Render tabs 2 & 3 surfaces. @returns {void} */
function renderInsightsArea() {
  const { resolved, synthesis } = currentSynthesis();
  const top = [...resolved].filter((r) => r.accepted).sort((a, b) => (b.effectiveWeight * b.confidenceScore) - (a.effectiveWeight * a.confidenceScore))[0];
  const summary = state.entries.length === 0
    ? 'Import notes or load a demo dataset to see evidence-linked insights.'
    : `${state.entries.length} entries analyzed across ${(state.reflection?.monthStats || []).length} month(s). ${top ? `Top finding: ${top.title} (${top.confidence}; ${top.evidenceIds.join(', ') || 'no IDs'}).` : 'No accepted insights yet.'}`;
  renderConfidenceSummary(els.confidenceSummary, summarizeConfidence(state.insights));
  renderEvidenceCoverage(els.evidenceCoverage, { coverageRatio: state.reflection?.coverageRatio ?? 0, totalEntries: state.entries.length, months: state.thinEvidence?.months || [] });
  renderInsightsSummary(els.insightsSummary, summary);
  renderInsights(els.insightsList, resolved);
  renderBlindSpots(els.blindSpotsList, state.reflection?.blindSpots || [], state.thinEvidence);
  renderChallengeList(els.challengeList, resolved);
  renderSynthesis(els.synthesisOutput, synthesis);
  renderQAThread(els.qaAnswer, state.qaThread);
}
/** Render header AI status. @returns {void} */
function renderAI() {
  const status = getAIStatus();
  renderAIModeBadge(els.aiModeBadge, status);
  renderKeyStatus(els.apiKeyStatus, status);
}
/** Full reactive render. @returns {void} */
function renderAll() {
  renderEntriesArea();
  renderInsightsArea();
  renderPlanArea();
  renderStoryArea();
  renderAI();
}
/** @param {boolean} [silent=false] Skip announcement. @returns {void} */
function buildPlan(silent = false) {
  state.plan = generatePlan({ entries: state.entries, insights: state.insights, challenges: state.challenges, ...readPlanInputs() });
  renderPlanArea();
  if (!silent) announce(`Next-year plan generated: ${state.plan.totalPlannedHoursPerWeek} hours per week within a ${state.plan.effortLimitHoursPerWeek}-hour limit.`);
}
/** @param {{ entries: any[], format: string, warnings: string[] }} result @param {string} label @param {any[]} [rawRows] @returns {void} */
function applyIngest(result, label, rawRows = []) {
  state.entries = result.entries;
  state.rawRows = rawRows;
  state.datasetLabel = label;
  state.challenges = {};
  state.plan = null;
  state.story = null;
  state.qaThread = [];
  const years = state.entries.map((e) => e.year).filter(Boolean);
  if (years.length) state.year = Math.max(...years);
  recompute();
  renderAll();
  persist();
}
/** Build the privacy-safe story from current state. @returns {void} */
function buildStoryNow() {
  state.story = buildStory({
    entries: state.entries, insights: state.insights, challenges: state.challenges, plan: state.plan,
    privacy: state.privacy, ...readStoryInputs(), year: state.year,
  });
  renderStoryArea();
}
/** Controller event handlers forwarded to initUIEvents. */
const handlers = {
  /** @param {'personal'|'team'} key @returns {void} */
  onDemo(key) {
    const meta = DEMO_DATASETS[key];
    if (!meta) return;
    const rows = meta.rows();
    applyIngest(ingestRows(rows, { defaultYear: 2024, format: 'json' }), meta.label, rows);
    if (els.importYear) els.importYear.value = String(state.year);
    if (els.importText) els.importText.value = '';
    renderFeedback(els.importFeedback, `Loaded ${meta.label}: ${state.entries.length} entries.`, 'success');
    announce(`Loaded ${meta.label} with ${state.entries.length} evidence entries.`);
  },
  /** @param {{ text?: string, filename?: string, format?: string, year?: number }} p @returns {void} */
  onIngest(p) {
    const payload = p || {};
    const result = ingestText(String(payload.text ?? ''), { filename: payload.filename || '', format: payload.format || '', defaultYear: payload.year || 2024 });
    if (result.entries.length === 0) {
      handlers.onIngestError(`Could not parse any entries.${result.warnings.length ? ` ${result.warnings[0]}` : ' Check the format and try again.'}`);
      return;
    }
    if (payload.year) state.year = payload.year;
    applyIngest(result, payload.filename || `Pasted ${result.format.toUpperCase()}`, []);
    const warn = result.warnings.length ? ` ${result.warnings[0]}` : '';
    renderFeedback(els.importFeedback, `Ingested ${result.entries.length} entries (${result.format}).${warn}`, 'success');
    announce(`Ingested ${result.entries.length} entries. Review insights in the next tab.`);
  },
  /** @param {string} message @returns {void} */
  onIngestError(message) {
    renderFeedback(els.importFeedback, message, 'error');
    announce(message);
  },
  /** @returns {void} */
  onClearImport() {
    renderFeedback(els.importFeedback, 'Inputs cleared.', 'info');
    announce('Import inputs cleared.');
  },
  /** @param {{ tags: string, keywords: string, ids: string }} snapshot @returns {void} */
  onApplyPrivacy(snapshot) {
    state.privacy = normalizePrivacy(snapshot);
    state.story = null;
    renderPrivacyInputs();
    renderEntriesArea();
    renderStoryArea();
    persist();
    const counts = redactionPreview(state.entries, state.privacy);
    renderFeedback(els.importFeedback, `Privacy rules applied: ${counts.privateCount} private, ${counts.publicCount} shareable.`, 'success');
    announce(`Privacy rules applied. ${counts.privateCount} private entries will be redacted from the story.`);
  },
  /** @param {{ tags: string, keywords: string, ids: string }} snapshot @returns {void} */
  onPrivacyDraftChange(snapshot) {
    renderPrivacyAuditPreview(els.privacyAuditPreview, redactionPreview(state.entries, normalizePrivacy(snapshot)));
  },
  /** @param {string} entryId @returns {void} */
  onToggleEntryPrivacy(entryId) {
    const privateTags = new Set(state.privacy.privateTags.map((t) => t.toLowerCase()));
    let found = false;
    state.entries = state.entries.map((entry) => {
      if (entry.id !== entryId) return entry;
      found = true;
      const tags = Array.isArray(entry.tags) ? entry.tags : [];
      const isPrivate = entry.private === true || tags.some((t) => privateTags.has(t)) || state.privacy.privateIds.includes(entry.id);
      if (isPrivate) {
        state.privacy.privateIds = state.privacy.privateIds.filter((id) => id !== entry.id);
        return { ...entry, private: false, tags: tags.filter((t) => !privateTags.has(t)) };
      }
      return { ...entry, private: true };
    });
    if (!found) return;
    state.story = null;
    renderPrivacyInputs();
    renderEntriesArea();
    renderStoryArea();
    persist();
    const updated = state.entries.find((e) => e.id === entryId);
    announce(updated && updated.private ? `${entryId} marked private.` : `${entryId} marked public.`);
  },
  /** @param {string} value @returns {void} */
  onImportTextInput(value) {
    if (String(value || '').length > 0) renderFeedback(els.importFeedback, `${String(value).length} characters ready. Click “Ingest evidence” to parse.`, 'info');
  },
  /** @returns {void} */
  onRefreshInsights() {
    if (state.entries.length === 0) {
      renderFeedback(els.importFeedback, 'Import entries or load a demo first.', 'error');
      announce('No entries to analyze. Import notes or load a demo dataset first.');
      return;
    }
    recompute();
    state.story = null;
    renderAll();
    persist();
    announce(`Re-analyzed ${state.entries.length} entries into ${state.insights.length} evidence-linked insights.`);
  },
  /** @param {string} question @returns {Promise<void>} */
  async onAsk(question) {
    const q = sanitizeString(question, 500);
    if (!q) return;
    if (els.qaInput) els.qaInput.value = '';
    state.qaThread = [...state.qaThread.slice(-8), { question: q, result: { answer: 'Searching your evidence…', confidence: 'Thin Evidence', intentLabel: 'Thinking' } }];
    renderQAThread(els.qaAnswer, state.qaThread);
    const result = await askQuestion(q, {
      entries: state.entries, insights: state.insights, reflection: state.reflection,
      challenges: state.challenges, plan: state.plan, privacy: state.privacy, includePrivate: true,
    });
    state.qaThread = [...state.qaThread.slice(0, -1), { question: q, result }];
    renderQAThread(els.qaAnswer, state.qaThread);
    announce(`Answer ready from the ${result.mode === 'gemini' ? 'Gemini-enhanced' : 'offline'} engine with ${result.confidence} confidence.`);
  },
  /** @param {{ insightId: string, action: string, context: string, weight?: number }} p @returns {void} */
  onChallenge(p) {
    const payload = p || {};
    const outcome = applyChallenge(state.challenges, payload.insightId, payload.action, { context: payload.context, weight: payload.weight });
    if (!outcome.ok) {
      announce(outcome.error || 'Could not apply challenge.');
      return;
    }
    state.challenges = outcome.challenges;
    state.story = null;
    renderInsightsArea();
    renderStoryArea();
    if (state.plan) buildPlan(true);
    persist();
    const labels = { disagree: 'marked Disagree — excluded from plan', 'add-context': 'context added', 'adjust-weight': 'weight adjusted', restore: 'restored to accepted' };
    announce(`${payload.insightId} ${labels[payload.action] || 'updated'}.`);
  },
  /** @returns {void} */
  onResetChallenges() {
    state.challenges = {};
    state.story = null;
    renderInsightsArea();
    renderStoryArea();
    if (state.plan) buildPlan(true);
    persist();
    announce('All challenges reset. Insights restored to accepted.');
  },
  /** @param {{ effortLimitHoursPerWeek: number, nextYear: number }} payload @returns {void} */
  onGeneratePlan(payload) {
    if (els.planEffortLimit) els.planEffortLimit.value = String(payload.effortLimitHoursPerWeek);
    if (els.planNextYear) els.planNextYear.value = String(payload.nextYear);
    state.story = null;
    buildPlan(false);
    renderStoryArea();
    persist();
  },
  /** @param {{ title?: string, narrative?: string }} [payload] @returns {void} */
  onBuildStory(payload) {
    const p = payload || {};
    state.story = buildStory({
      entries: state.entries, insights: state.insights, challenges: state.challenges, plan: state.plan,
      privacy: state.privacy, title: p.title, narrative: p.narrative, year: state.year,
    });
    renderStoryArea();
    renderFeedback(els.storyFeedback, `Story built. ${state.story.audit.auditLabel}`, 'success');
    announce(`Privacy-safe story built. ${state.story.audit.privateEntriesRemoved} private entries removed by the redaction audit.`);
  },
  /** @returns {Promise<void>} */
  async onCopyStory() {
    if (!state.story) buildStoryNow();
    if (!state.story) return;
    const text = state.story.markdown;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch { copied = false; }
    if (!copied && els.storyMarkdown) {
      els.storyMarkdown.value = text;
      els.storyMarkdown.focus();
      els.storyMarkdown.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
    }
    renderFeedback(els.storyFeedback, copied ? 'Markdown copied to clipboard.' : 'Copy failed — select the Markdown text and copy manually.', copied ? 'success' : 'error');
    announce(copied ? 'Story Markdown copied.' : 'Copy failed.');
  },
  /** @returns {void} */
  onDownloadStory() {
    if (!state.story) buildStoryNow();
    if (!state.story) return;
    try {
      const blob = new Blob([state.story.markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `yearlens-story-${state.story.year}.md`;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      renderFeedback(els.storyFeedback, 'Markdown download started.', 'success');
    } catch {
      renderFeedback(els.storyFeedback, 'Download failed — use Copy Markdown instead.', 'error');
    }
  },
  /** @returns {void} */
  onPrintStory() {
    if (!state.story) buildStoryNow();
    if (typeof window !== 'undefined' && typeof window.print === 'function') window.print();
  },
  /** @returns {void} */
  onOpenApiKey() {
    renderAI();
    if (els.apiKeyInput && typeof els.apiKeyInput.focus === 'function') els.apiKeyInput.focus();
  },
  /** @param {string} key @returns {void} */
  onApiKeySave(key) {
    const res = setApiKey(key);
    if (!res.ok) {
      renderAI();
      renderFeedback(els.apiKeyStatus, res.error || 'Invalid API key.', 'error');
      announce(res.error || 'Invalid API key.');
      return;
    }
    const status = getAIStatus();
    renderAIModeBadge(els.aiModeBadge, status);
    if (els.apiKeyStatus) {
      els.apiKeyStatus.className = 'key-status is-configured';
      els.apiKeyStatus.textContent = `Key saved in page memory (${status.maskedKey}) — never persisted. Model ${status.model}.`;
    }
    announce('Gemini API key stored in page memory only. Hybrid mode enabled.');
  },
  /** @returns {void} */
  onApiKeyClear() {
    clearApiKey();
    renderAI();
    if (els.apiKeyStatus) {
      els.apiKeyStatus.className = 'key-status';
      els.apiKeyStatus.textContent = 'Key cleared from memory. Offline heuristic engine active.';
    }
    announce('Gemini API key cleared from memory. Offline mode active.');
  },
};
/** Restore persisted workspace into state (never API keys). @returns {void} */
function restoreWorkspace() {
  const loaded = loadWorkspace();
  if (!loaded.ok) return;
  const ws = loaded.workspace;
  if (!Array.isArray(ws.entries) || ws.entries.length === 0) return;
  state.entries = ws.entries;
  state.rawRows = ws.rawRows || [];
  state.privacy = normalizePrivacy({
    tags: (ws.privacy?.privateTags || ['private']).join(','),
    keywords: (ws.privacy?.privateKeywords || []).join(','),
    ids: (ws.privacy?.privateIds || []).join(','),
  });
  state.challenges = normalizeChallengeState(ws.challenges || {});
  state.plan = ws.plan || null;
  state.datasetLabel = ws.datasetLabel || '';
  const years = state.entries.map((e) => e.year).filter(Boolean);
  if (years.length) state.year = Math.max(...years);
  recompute();
}
/** Bootstrap the app once DOM is ready. @returns {void} */
function init() {
  els = cacheElements();
  restoreWorkspace();
  renderPrivacyInputs();
  if (els.importYear) els.importYear.value = String(state.year || 2024);
  if (els.planNextYear && !els.planNextYear.value) els.planNextYear.value = String(new Date().getFullYear() + 1);
  if (state.plan) {
    if (els.planEffortLimit) els.planEffortLimit.value = String(state.plan.effortLimitHoursPerWeek);
    if (els.planNextYear) els.planNextYear.value = String(state.plan.nextYear);
  }
  renderQASuggestions(els.qaSuggestions, DEFAULT_QUESTIONS.slice(0, 4));
  initTabs(document);
  initDisclosures(document);
  initShortcuts(document, {
    onEscape: () => { if (els.apiKeyDialog && els.apiKeyDialog.open) closeDialog(els.apiKeyDialog, els.btnOpenApiKey); },
    onHelp: () => announce('Keyboard shortcuts: Alt plus 1 through 5 switches workflow tabs. Alt 0 focuses the active tab. Escape closes dialogs.'),
  });
  initUIEvents(handlers, { elements: els });
  renderAll();
  announce(state.entries.length > 0
    ? `YearLens Studio ready with ${state.entries.length} restored evidence entries.`
    : 'YearLens Studio ready. Load a demo dataset or import notes to begin.');
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
}
