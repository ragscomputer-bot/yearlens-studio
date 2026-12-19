/**
 * @file Centralized DOM element cache and event wiring for YearLens Studio.
 * Matches the `data-*` hooks exposed by `src/ui-renderers.js`:
 *  - entries:   [data-entry-action="toggle-private"][data-entry-id]
 *  - QA:        [data-question] suggestion chips
 *  - challenge: [data-challenge-action][data-insight-id] + [data-context-input]/[data-weight-input]
 * The Gemini API key is only forwarded from the modal input to the handler
 * (memory-only); this module never touches localStorage/sessionStorage.
 */

import { INGESTION } from './constants.js';
import { sanitizeNumber, sanitizeString } from './security.js';
import { openDialog, closeDialog, announce } from './ui-accessibility.js';

/**
 * Element ID map used to build the cache.
 * @type {Readonly<Record<string, string>>}
 */
export const ELEMENT_IDS = Object.freeze({
  btnDemoPersonal: 'btn-demo-personal',
  btnDemoTeam: 'btn-demo-team',
  aiModeBadge: 'ai-mode-badge',
  btnOpenApiKey: 'btn-open-api-key',
  liveRegion: 'live-region',
  tabImport: 'tab-import',
  panelImport: 'panel-import',
  importText: 'import-text',
  importFile: 'import-file',
  importFormat: 'import-format',
  importYear: 'import-year',
  btnIngest: 'btn-ingest',
  btnClearImport: 'btn-clear-import',
  importFeedback: 'import-feedback',
  privacyTags: 'privacy-tags',
  privacyKeywords: 'privacy-keywords',
  privacyIds: 'privacy-ids',
  btnApplyPrivacy: 'btn-apply-privacy',
  privacyAuditPreview: 'privacy-audit-preview',
  thinEvidenceSummary: 'thin-evidence-summary',
  entriesCount: 'entries-count',
  entriesList: 'entries-list',
  confidenceSummary: 'confidence-summary',
  evidenceCoverage: 'evidence-coverage',
  insightsSummary: 'insights-summary',
  btnRefreshInsights: 'btn-refresh-insights',
  insightsList: 'insights-list',
  blindSpotsList: 'blind-spots-list',
  qaForm: 'qa-form',
  qaInput: 'qa-input',
  qaSubmit: 'qa-submit',
  qaSuggestions: 'qa-suggestions',
  qaAnswer: 'qa-answer',
  challengeList: 'challenge-list',
  btnResetChallenges: 'btn-reset-challenges',
  synthesisOutput: 'synthesis-output',
  planEffortLimit: 'plan-effort-limit',
  planNextYear: 'plan-next-year',
  btnGeneratePlan: 'btn-generate-plan',
  planSummary: 'plan-summary',
  planBuckets: 'plan-buckets',
  planQuarters: 'plan-quarters',
  planGuards: 'plan-guardrails',
  planGuardrails: 'plan-guardrails',
  planExcluded: 'plan-excluded',
  storyTitle: 'story-title',
  storyNarrative: 'story-narrative',
  btnBuildStory: 'btn-build-story',
  btnCopyStory: 'btn-copy-story',
  btnDownloadStory: 'btn-download-story',
  btnPrintStory: 'btn-print-story',
  storyAudit: 'story-audit',
  storyFeedback: 'story-feedback',
  storyPreview: 'story-preview',
  storyMarkdown: 'story-markdown',
  apiKeyDialog: 'api-key-dialog',
  apiKeyForm: 'api-key-form',
  apiKeyClose: 'api-key-close',
  apiKeyInput: 'api-key-input',
  apiKeySave: 'api-key-save',
  apiKeyClear: 'api-key-clear',
  apiKeyStatus: 'api-key-status',
});

/**
 * Cache all workspace elements by ID.
 * @param {Document} [doc=document] Document to query.
 * @returns {Record<string, HTMLElement|null>} Cached elements.
 */
export function cacheElements(doc) {
  const scope = doc || (typeof document !== 'undefined' ? document : null);
  /** @type {Record<string, HTMLElement|null>} */
  const out = {};
  for (const [key, id] of Object.entries(ELEMENT_IDS)) {
    out[key] = scope ? scope.getElementById(id) : null;
  }
  return out;
}

/**
 * Create a debounced function with a `.cancel()` method.
 * @template {(...args: any[]) => any} F
 * @param {F} fn Function.
 * @param {number} [waitMs=180] Delay.
 * @returns {F & { cancel: () => void }} Debounced function.
 */
export function debounce(fn, waitMs = 180) {
  /** @type {ReturnType<typeof setTimeout>|null} */
  let timer = null;
  /**
   * @param {...any} args Args.
   * @returns {void}
   */
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, waitMs);
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return /** @type {F & { cancel: () => void }} */ (wrapped);
}

/**
 * Validate an uploaded file's extension and size.
 * @param {File} file File object.
 * @returns {{ ok: boolean, error: string }} Validation.
 */
export function validateUploadFile(file) {
  if (!file) return { ok: false, error: 'No file selected.' };
  const name = String(file.name || '').toLowerCase();
  const ext = name.match(/\.[a-z0-9]+$/)?.[0] || '';
  if (!INGESTION.ACCEPTED_EXTENSIONS.includes(ext)) {
    return { ok: false, error: `Unsupported file type "${ext || 'unknown'}". Use .csv, .tsv, .json, .txt, or .md.` };
  }
  if (Number(file.size) > INGESTION.MAX_FILE_BYTES) {
    return { ok: false, error: `File is too large (max ${Math.round(INGESTION.MAX_FILE_BYTES / 1024)} KB).` };
  }
  return { ok: true, error: '' };
}

/**
 * Read a file as text using modern or legacy APIs.
 * @param {File} file File object.
 * @returns {Promise<string>} File text.
 */
export function readFileAsText(file) {
  if (file && typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('File reading is unavailable in this environment.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read file.'));
    reader.readAsText(file);
  });
}

/**
 * Read privacy inputs into a normalized snapshot.
 * @param {Record<string, HTMLElement|null>} els Cached elements.
 * @returns {{ tags: string, keywords: string, ids: string }} Raw snapshot.
 */
export function readPrivacyInputs(els) {
  return {
    tags: els.privacyTags ? els.privacyTags.value : '',
    keywords: els.privacyKeywords ? els.privacyKeywords.value : '',
    ids: els.privacyIds ? els.privacyIds.value : '',
  };
}

/**
 * Wire all DOM events to controller handlers. Returns a cleanup function.
 * @param {Record<string, any>} handlers Controller callbacks.
 * @param {object} [options] Options.
 * @param {Record<string, HTMLElement|null>} [options.elements] Pre-cached elements.
 * @returns {() => void} Cleanup function.
 */
export function initUIEvents(handlers, options = {}) {
  const els = options.elements || cacheElements();
  /** @type {Array<() => void>} */
  const cleanups = [];
  const h = handlers || {};
  /** @type {() => void} */
  let noop = () => {};
  if (!els.importText) return noop;

  /**
   * Register an event listener and track its removal.
   * @param {EventTarget|null} target Target.
   * @param {string} type Event type.
   * @param {(event: any) => void} listener Listener.
   * @param {AddEventListenerOptions} [opts] Options.
   * @returns {void}
   */
  const on = (target, type, listener, opts) => {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, listener, opts);
    cleanups.push(() => target.removeEventListener(type, listener, opts));
  };

  /**
   * Call an optional handler safely.
   * @param {string} name Handler name.
   * @param {...any} args Args.
   * @returns {void}
   */
  const call = (name, ...args) => {
    if (typeof h[name] === 'function') h[name](...args);
  };

  // ---- Header: demo datasets & API key modal ----
  on(els.btnDemoPersonal, 'click', () => call('onDemo', 'personal'));
  on(els.btnDemoTeam, 'click', () => call('onDemo', 'team'));

  on(els.btnOpenApiKey, 'click', () => {
    openDialog(els.apiKeyDialog, els.btnOpenApiKey);
    call('onOpenApiKey');
  });
  on(els.apiKeyClose, 'click', () => closeDialog(els.apiKeyDialog, els.btnOpenApiKey));
  on(els.apiKeyDialog, 'cancel', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    closeDialog(els.apiKeyDialog, els.btnOpenApiKey);
  });

  /**
   * Forward the modal key input to the memory-only handler and clear the field.
   * @returns {void}
   */
  const saveKeyFromInput = () => {
    const raw = els.apiKeyInput ? els.apiKeyInput.value : '';
    if (!sanitizeString(raw, 200)) {
      announce('Enter a Gemini API key first.');
      return;
    }
    call('onApiKeySave', raw);
    if (els.apiKeyInput) els.apiKeyInput.value = '';
  };
  on(els.apiKeySave, 'click', saveKeyFromInput);
  on(els.apiKeyForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    saveKeyFromInput();
  });
  on(els.apiKeyInput, 'keydown', (event) => {
    if (event.key === 'Enter') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      saveKeyFromInput();
    }
  });
  on(els.apiKeyClear, 'click', () => {
    if (els.apiKeyInput) els.apiKeyInput.value = '';
    call('onApiKeyClear');
  });

  // ---- Panel 1: Import & Privacy ----
  /**
   * Validate/read the chosen file or textarea and forward to the controller.
   * @returns {Promise<void>}
   */
  const ingestFromInputs = async () => {
    const year = sanitizeNumber(els.importYear ? els.importYear.value : 2024, { min: 1970, max: 2100, fallback: 2024, decimals: 0 });
    const format = els.importFormat ? els.importFormat.value : '';
    const file = els.importFile && els.importFile.files ? els.importFile.files[0] : null;
    if (file) {
      const valid = validateUploadFile(file);
      if (!valid.ok) {
        call('onIngestError', valid.error);
        return;
      }
      try {
        const text = await readFileAsText(file);
        call('onIngest', { text, filename: file.name, format, year, source: 'file' });
      } catch {
        call('onIngestError', 'Could not read the selected file. Try pasting its contents instead.');
      }
      return;
    }
    const text = els.importText ? els.importText.value : '';
    if (!String(text).trim()) {
      call('onIngestError', 'Paste some notes or choose a file first.');
      return;
    }
    call('onIngest', { text, filename: '', format, year, source: 'paste' });
  };

  on(els.btnIngest, 'click', () => { ingestFromInputs(); });
  on(els.importFile, 'change', () => {
    const file = els.importFile && els.importFile.files ? els.importFile.files[0] : null;
    if (file) ingestFromInputs();
  });
  on(els.btnClearImport, 'click', () => {
    if (els.importText) els.importText.value = '';
    if (els.importFile) els.importFile.value = '';
    if (els.importFormat) els.importFormat.value = '';
    call('onClearImport');
  });

  on(els.btnApplyPrivacy, 'click', () => call('onApplyPrivacy', readPrivacyInputs(els)));

  on(els.entriesList, 'click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const btn = target.closest('[data-entry-action="toggle-private"]');
    if (!btn) return;
    const id = btn.getAttribute('data-entry-id') || '';
    if (id) call('onToggleEntryPrivacy', id);
  });

  // ---- Panel 2: Insights ----
  on(els.btnRefreshInsights, 'click', () => call('onRefreshInsights'));

  // ---- Panel 3: Ask & Challenge ----
  on(els.qaForm, 'submit', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const question = sanitizeString(els.qaInput ? els.qaInput.value : '', 500);
    if (!question) {
      announce('Type a question first.');
      if (els.qaInput && typeof els.qaInput.focus === 'function') els.qaInput.focus();
      return;
    }
    call('onAsk', question);
  });

  /**
   * Delegate question-chip clicks inside suggestions or answers.
   * @param {Event} event Click event.
   * @returns {void}
   */
  const onQuestionClick = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const btn = target.closest('[data-question]');
    if (!btn) return;
    const question = btn.getAttribute('data-question') || '';
    if (question) call('onAsk', question);
  };
  on(els.qaSuggestions, 'click', onQuestionClick);
  on(els.qaAnswer, 'click', onQuestionClick);

  on(els.challengeList, 'click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const btn = target.closest('[data-challenge-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-challenge-action') || '';
    const insightId = btn.getAttribute('data-insight-id') || '';
    const item = btn.closest('.challenge-item');
    const contextInput = item ? item.querySelector('[data-context-input]') : null;
    const weightInput = item ? item.querySelector('[data-weight-input]') : null;
    const context = contextInput && 'value' in contextInput ? String(contextInput.value) : '';
    const weightRaw = weightInput && 'value' in weightInput ? Number(weightInput.value) : undefined;
    if (!insightId || !action) return;
    call('onChallenge', { insightId, action, context, weight: weightRaw });
  });
  on(els.btnResetChallenges, 'click', () => call('onResetChallenges'));

  // ---- Panel 4: Next-Year Plan ----
  on(els.btnGeneratePlan, 'click', () => {
    const effortLimitHoursPerWeek = sanitizeNumber(els.planEffortLimit ? els.planEffortLimit.value : 10, { min: 1, max: 60, fallback: 10, decimals: 2 });
    const nextYear = sanitizeNumber(els.planNextYear ? els.planNextYear.value : new Date().getFullYear() + 1, { min: 2024, max: 2100, fallback: new Date().getFullYear() + 1, decimals: 0 });
    call('onGeneratePlan', { effortLimitHoursPerWeek, nextYear });
  });

  // ---- Panel 5: Shareable Story ----
  on(els.btnBuildStory, 'click', () => {
    call('onBuildStory', {
      title: els.storyTitle ? els.storyTitle.value : '',
      narrative: els.storyNarrative ? els.storyNarrative.value : '',
    });
  });
  on(els.btnCopyStory, 'click', () => call('onCopyStory'));
  on(els.btnDownloadStory, 'click', () => call('onDownloadStory'));
  on(els.btnPrintStory, 'click', () => call('onPrintStory'));

  // ---- Debounced input handlers ----
  const onImportTextDebounced = debounce((value) => call('onImportTextInput', value), 180);
  const onPrivacyDebounced = debounce(() => call('onPrivacyDraftChange', readPrivacyInputs(els)), 200);
  const onQuestionDebounced = debounce((value) => call('onQuestionInput', value), 200);

  on(els.importText, 'input', () => onImportTextDebounced(els.importText ? els.importText.value : ''));
  on(els.qaInput, 'input', () => onQuestionDebounced(els.qaInput ? els.qaInput.value : ''));
  on(els.privacyTags, 'input', onPrivacyDebounced);
  on(els.privacyKeywords, 'input', onPrivacyDebounced);
  on(els.privacyIds, 'input', onPrivacyDebounced);

  return () => {
    onImportTextDebounced.cancel();
    onPrivacyDebounced.cancel();
    onQuestionDebounced.cancel();
    for (const cleanup of cleanups) cleanup();
  };
}
