/**
 * @file Pure DOM renderers for all five YearLens Studio workflow tabs.
 * Zero XSS: dynamic text is written via `textContent` or escaped then passed
 * through `setSanitizedHTML`. Interactive controls are created with DOM APIs
 * (never raw innerHTML) and expose `data-*` hooks for event delegation:
 *  - entries:   [data-entry-action="toggle-private"][data-entry-id]
 *  - QA:        [data-question] suggestion chips
 *  - challenge: [data-challenge-action="disagree|add-context|adjust-weight|restore"][data-insight-id]
 *               [data-context-input="<insightId>"] and [data-weight-input="<insightId>"]
 */

import { CATEGORIES } from './constants.js';
import { escapeHTML, setSanitizedHTML, setTextContent, sanitizeString, sanitizeNumber } from './security.js';
import { BUCKET_META } from './planner-engine.js';
import { DEFAULT_QUESTIONS } from './qa-engine.js';

/**
 * Resolve a container element or ID.
 * @param {string|Element|null|undefined} target Element or ID.
 * @returns {Element|null} Element or null.
 */
function resolve(target) {
  if (!target) return null;
  if (typeof target === 'string') {
    return typeof document !== 'undefined' ? document.getElementById(target) : null;
  }
  return target && typeof target === 'object' && 'nodeType' in target ? target : null;
}

/**
 * Get the document for a container.
 * @param {Element|null} container Container.
 * @returns {Document|null} Document or null.
 */
function docOf(container) {
  if (container && container.ownerDocument) return container.ownerDocument;
  if (typeof document !== 'undefined') return document;
  return null;
}

/**
 * Create an element with safe text content.
 * @param {Document} doc Document.
 * @param {string} tag Tag name.
 * @param {string} [className] Class name.
 * @param {unknown} [text] Text content (set via textContent).
 * @returns {HTMLElement} Created element.
 */
function h(doc, tag, className = '', text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text ?? '');
  return node;
}

/**
 * Clear all children safely.
 * @param {Element} container Container.
 * @returns {void}
 */
function clear(container) {
  container.textContent = '';
}

/**
 * Create a safe badge element.
 * @param {Document} doc Document.
 * @param {string} label Label text.
 * @param {string} variant Badge variant suffix.
 * @param {string} [extraClass] Extra classes.
 * @returns {HTMLElement} Badge span.
 */
function badge(doc, label, variant, extraClass = '') {
  return h(doc, 'span', `badge badge--${variant}${extraClass ? ` ${extraClass}` : ''}`, label);
}

/**
 * Create an evidence-ID chip.
 * @param {Document} doc Document.
 * @param {string} id Evidence ID.
 * @param {string} [title] Hover title.
 * @returns {HTMLElement} Chip span.
 */
function chip(doc, id, title = '') {
  const node = h(doc, 'span', 'evidence-chip', id);
  if (title) node.title = title;
  return node;
}

/**
 * Map a confidence label to a badge variant.
 * @param {string} label Confidence label.
 * @returns {string} Variant.
 */
function confidenceVariant(label) {
  if (label === 'Strong') return 'strong';
  if (label === 'Moderate') return 'moderate';
  return 'thin';
}

/**
 * Map an insight status to a badge variant.
 * @param {string} status Challenge status.
 * @returns {string} Variant.
 */
function statusVariant(status) {
  if (status === 'disagreed') return 'danger';
  if (status === 'context-added') return 'private';
  if (status === 'weight-adjusted') return 'warning';
  return 'public';
}

/**
 * Map an insight status to a readable label.
 * @param {string} status Challenge status.
 * @returns {string} Label.
 */
function statusLabel(status) {
  if (status === 'disagreed') return 'Disagreed';
  if (status === 'context-added') return 'Context added';
  if (status === 'weight-adjusted') return 'Weight adjusted';
  return 'Accepted';
}

/**
 * Show an empty state using sanitized static HTML.
 * @param {Element} container Container.
 * @param {string} message Message.
 * @returns {void}
 */
function emptyState(container, message) {
  setSanitizedHTML(container, `<p class="empty-state">${escapeHTML(message)}</p>`);
}

/* ==========================================================================
   1. Import & Privacy
   ========================================================================== */

/**
 * Render the evidence entries list with privacy toggles.
 * @param {string|Element|null} container Target container.
 * @param {Array<Record<string, any>>} entries Normalized entries.
 * @returns {void}
 */
export function renderEntriesList(container, entries) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) {
    emptyState(root, 'No evidence entries yet. Paste notes, upload a file, or load a demo dataset to begin.');
    return;
  }
  clear(root);
  const frag = doc.createDocumentFragment();
  for (const entry of list) {
    const isPrivate = entry.private === true;
    const row = h(doc, 'article', `entry-row${isPrivate ? ' is-private' : ''}`);
    row.setAttribute('data-entry-id', String(entry.id || ''));

    const idEl = h(doc, 'span', 'entry-row__id', entry.id || 'ev-???');
    frag.appendChild(row);
    row.appendChild(idEl);

    const body = h(doc, 'div', 'entry-row__body');
    body.appendChild(h(doc, 'p', 'entry-row__text', entry.text || ''));

    const meta = h(doc, 'div', 'entry-row__meta');
    const metaBits = [];
    if (entry.date) metaBits.push(entry.date);
    else if (entry.monthLabel) metaBits.push(entry.monthLabel);
    const catMeta = CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (entry.category)];
    metaBits.push(catMeta ? catMeta.label : (entry.category || 'Other'));
    if (entry.hours > 0) metaBits.push(`${entry.hours}h`);
    if (entry.amount) metaBits.push(`$${entry.amount}`);
    for (const bit of metaBits) meta.appendChild(h(doc, 'span', '', bit));

    const polarity = entry.sentiment?.polarity || 'neutral';
    const variant = polarity === 'positive' ? 'strong' : polarity === 'negative' ? 'thin' : 'offline';
    meta.appendChild(badge(doc, polarity, variant));

    if (Array.isArray(entry.tags) && entry.tags.length > 0) {
      meta.appendChild(h(doc, 'span', '', `tags: ${entry.tags.join(', ')}`));
    }
    body.appendChild(meta);
    row.appendChild(body);

    const actions = h(doc, 'div', 'entry-row__actions');
    const privacyBadge = badge(doc, isPrivate ? 'Private' : 'Public', isPrivate ? 'private' : 'public');
    actions.appendChild(privacyBadge);
    const toggle = h(doc, 'button', 'btn btn--small btn--ghost', isPrivate ? 'Make public' : 'Mark private');
    toggle.setAttribute('type', 'button');
    toggle.setAttribute('data-entry-action', 'toggle-private');
    toggle.setAttribute('data-entry-id', String(entry.id || ''));
    toggle.setAttribute('aria-pressed', String(isPrivate));
    toggle.setAttribute('aria-label', `${isPrivate ? 'Make public' : 'Mark private'}: ${entry.id || ''}`);
    actions.appendChild(toggle);
    row.appendChild(actions);
  }
  root.appendChild(frag);
}

/**
 * Render the entries count pill.
 * @param {string|Element|null} target Count element.
 * @param {number} count Entry count.
 * @returns {void}
 */
export function renderEntriesCount(target, count) {
  const el = resolve(target);
  if (!el) return;
  setTextContent(el, String(Number(count) || 0));
}

/**
 * Render thin-evidence badges and coverage into a summary container.
 * @param {string|Element|null} container Target container.
 * @param {{ badges?: string[], coverageRatio?: number, totalEntries?: number, thinMonths?: number[], missingMonths?: number[], thinCategories?: string[] }|null} report Thin-evidence report.
 * @returns {void}
 */
export function renderThinEvidenceSummary(container, report) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  clear(root);
  if (!report || !Array.isArray(report.badges) || report.badges.length === 0) {
    root.appendChild(badge(doc, 'Coverage looks adequate', 'strong'));
    return;
  }
  for (const text of report.badges) {
    const lower = String(text).toLowerCase();
    const variant = lower.startsWith('no data') ? 'warning' : 'thin';
    root.appendChild(badge(doc, text, variant));
  }
}

/**
 * Render the privacy audit preview badges (private vs shareable counts).
 * @param {string|Element|null} container Target container.
 * @param {{ total?: number, privateCount?: number, publicCount?: number }|null} preview Preview counts.
 * @returns {void}
 */
export function renderPrivacyAuditPreview(container, preview) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  const p = preview || { total: 0, privateCount: 0, publicCount: 0 };
  clear(root);
  root.appendChild(badge(doc, `Private: ${p.privateCount || 0}`, 'private'));
  root.appendChild(badge(doc, `Shareable: ${p.publicCount || 0}`, 'public'));
  root.appendChild(badge(doc, `Total: ${p.total || 0}`, 'offline'));
}

/**
 * Render feedback text safely.
 * @param {string|Element|null} target Feedback container.
 * @param {string} message Message.
 * @param {'info'|'success'|'error'} [type='info'] Type.
 * @returns {void}
 */
export function renderFeedback(target, message, type = 'info') {
  const el = resolve(target);
  if (!el) return;
  el.className = type === 'error' ? 'feedback is-error' : type === 'success' ? 'feedback is-success' : 'feedback';
  setTextContent(el, message);
}

/* ==========================================================================
   2. Insights & Evidence
   ========================================================================== */

/**
 * Render confidence count badges.
 * @param {string|Element|null} container Target container.
 * @param {{ Strong?: number, Moderate?: number, 'Thin Evidence'?: number }|null} counts Confidence counts.
 * @returns {void}
 */
export function renderConfidenceSummary(container, counts) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  const c = counts || {};
  clear(root);
  root.appendChild(badge(doc, `Strong ${c.Strong || 0}`, 'strong'));
  root.appendChild(badge(doc, `Moderate ${c.Moderate || 0}`, 'moderate'));
  root.appendChild(badge(doc, `Thin Evidence ${c['Thin Evidence'] || 0}`, 'thin'));
}

/**
 * Render evidence coverage bar and summary.
 * @param {string|Element|null} container Target container.
 * @param {{ coverageRatio?: number, totalEntries?: number, months?: Array<{ label: string, status: string, count: number }> }|null} coverage Coverage data.
 * @returns {void}
 */
export function renderEvidenceCoverage(container, coverage) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  clear(root);
  const ratio = Math.max(0, Math.min(1, Number(coverage?.coverageRatio) || 0));
  const pct = Math.round(ratio * 100);
  const total = Number(coverage?.totalEntries) || 0;

  const bar = h(doc, 'div', 'coverage-bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(pct));
  bar.setAttribute('aria-label', 'Month evidence coverage');
  const fill = h(doc, 'div', 'coverage-bar__fill');
  fill.style.width = `${pct}%`;
  bar.appendChild(fill);
  root.appendChild(bar);
  root.appendChild(h(doc, 'p', '', `${pct}% of months have adequate evidence (${total} ${total === 1 ? 'entry' : 'entries'}).`));

  if (Array.isArray(coverage?.months) && coverage.months.length > 0) {
    const row = h(doc, 'div', 'badge-row');
    for (const m of coverage.months) {
      const variant = m.status === 'ok' ? 'public' : m.status === 'missing' ? 'warning' : 'thin';
      row.appendChild(badge(doc, `${m.label}: ${m.status === 'missing' ? 'no data' : `${m.count} ${m.status}`}`, variant));
    }
    root.appendChild(row);
  }
}

/**
 * Render the quick insights summary text.
 * @param {string|Element|null} target Target element.
 * @param {string} text Summary.
 * @returns {void}
 */
export function renderInsightsSummary(target, text) {
  const el = resolve(target);
  if (!el) return;
  setTextContent(el, text || '');
}

/**
 * Render insight cards with confidence badges and evidence chips.
 * @param {string|Element|null} container Target container.
 * @param {Array<Record<string, any>>} insights Resolved insights (from resolveInsights).
 * @returns {void}
 */
export function renderInsights(container, insights) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  const list = Array.isArray(insights) ? insights : [];
  if (list.length === 0) {
    emptyState(root, 'No insights yet. Import entries first, then re-analyze the year.');
    return;
  }
  clear(root);
  const frag = doc.createDocumentFragment();
  for (const ins of list) {
    const status = ins.status || 'accepted';
    const card = h(doc, 'article', 'insight-card');
    card.setAttribute('data-insight-id', String(ins.id || ''));
    card.setAttribute('data-status', status);

    const head = h(doc, 'div', 'insight-card__head');
    head.appendChild(h(doc, 'h4', 'insight-card__title', ins.title || 'Insight'));
    const badges = h(doc, 'div', 'badge-row');
    badges.appendChild(badge(doc, ins.confidence || 'Thin Evidence', confidenceVariant(ins.confidence)));
    if (status !== 'accepted') badges.appendChild(badge(doc, statusLabel(status), statusVariant(status)));
    head.appendChild(badges);
    card.appendChild(head);

    card.appendChild(h(doc, 'p', 'insight-card__summary', ins.displaySummary || ins.summary || ''));

    const meta = h(doc, 'div', 'insight-card__meta');
    meta.appendChild(h(doc, 'span', '', `${Number(ins.sampleSize) || 0} supporting ${(Number(ins.sampleSize) || 0) === 1 ? 'entry' : 'entries'}`));
    if (ins.status === 'weight-adjusted') meta.appendChild(h(doc, 'span', '', `Weight ×${ins.effectiveWeight}`));
    for (const id of Array.isArray(ins.evidenceIds) ? ins.evidenceIds : []) {
      meta.appendChild(chip(doc, id));
    }
    card.appendChild(meta);

    if (ins.userContext) {
      card.appendChild(h(doc, 'p', 'context-note', `Your context: ${ins.userContext}`));
    }
    frag.appendChild(card);
  }
  root.appendChild(frag);
}

/**
 * Render possible blind spots and thin-evidence notices.
 * @param {string|Element|null} container Target container.
 * @param {string[]} blindSpots Blind spot headlines.
 * @param {{ badges?: string[] }|null} [thinReport] Thin-evidence report.
 * @returns {void}
 */
export function renderBlindSpots(container, blindSpots, thinReport = null) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  clear(root);
  const spots = Array.isArray(blindSpots) ? blindSpots : [];
  if (spots.length === 0 && (!thinReport || !Array.isArray(thinReport.badges) || thinReport.badges.length === 0)) {
    emptyState(root, 'No blind spots flagged from the current evidence. Missing months could still hide something.');
    return;
  }
  for (const text of spots) {
    root.appendChild(h(doc, 'p', 'blindspot-item', text));
  }
  if (thinReport && Array.isArray(thinReport.badges)) {
    for (const text of thinReport.badges) {
      root.appendChild(h(doc, 'p', 'blindspot-item', text));
    }
  }
}

/* ==========================================================================
   3. Ask & Challenge
   ========================================================================== */

/**
 * Render suggested question chips.
 * @param {string|Element|null} container Target container.
 * @param {string[]} [questions] Questions.
 * @returns {void}
 */
export function renderQASuggestions(container, questions = DEFAULT_QUESTIONS) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  clear(root);
  const list = Array.isArray(questions) ? questions : [];
  for (const q of list) {
    const btn = h(doc, 'button', 'suggestion-chip', q);
    btn.setAttribute('type', 'button');
    btn.setAttribute('data-question', String(q));
    root.appendChild(btn);
  }
}

/**
 * Build a mode label for an answer result.
 * @param {Record<string, any>} result Answer result.
 * @returns {string} Label.
 */
function answerModeLabel(result) {
  if (result.mode === 'gemini') return 'Gemini enhanced · evidence-cited';
  if (result.fallbackReason) return 'Offline fallback';
  return 'Offline heuristic engine';
}

/**
 * Build the DOM for one answer result.
 * @param {Document} doc Document.
 * @param {Record<string, any>} result Answer result.
 * @returns {HTMLElement} Answer element.
 */
function buildAnswerNode(doc, result) {
  const box = h(doc, 'div', 'qa-answer');
  const meta = h(doc, 'div', 'answer-box__meta');
  if (result.intentLabel) meta.appendChild(badge(doc, result.intentLabel, 'offline'));
  meta.appendChild(badge(doc, result.confidence || 'Thin Evidence', confidenceVariant(result.confidence)));
  meta.appendChild(badge(doc, answerModeLabel(result), result.mode === 'gemini' ? 'gemini' : 'neutral'));
  box.appendChild(meta);

  const paragraphs = String(result.answer || '').split(/\n{2,}/).filter(Boolean);
  if (paragraphs.length === 0) {
    box.appendChild(h(doc, 'p', '', 'No answer available.'));
  } else {
    for (const para of paragraphs) box.appendChild(h(doc, 'p', '', para));
  }

  if (result.fallbackReason && result.mode !== 'gemini') {
    box.appendChild(h(doc, 'p', 'field__hint', `Note: ${result.fallbackReason}`));
  }

  const evidence = Array.isArray(result.evidence) ? result.evidence : [];
  if (evidence.length > 0) {
    const evRow = h(doc, 'div', 'answer-box__evidence');
    evRow.appendChild(h(doc, 'span', 'field__hint', 'Evidence:'));
    for (const ev of evidence) {
      const label = `${ev.id}${ev.date ? ` · ${ev.date}` : ''}`;
      evRow.appendChild(chip(doc, label, ev.snippet || ''));
    }
    box.appendChild(evRow);
  } else if (Array.isArray(result.evidenceIds) && result.evidenceIds.length > 0) {
    const evRow = h(doc, 'div', 'answer-box__evidence');
    for (const id of result.evidenceIds) evRow.appendChild(chip(doc, id));
    box.appendChild(evRow);
  }

  if (Array.isArray(result.followUps) && result.followUps.length > 0) {
    const row = h(doc, 'div', 'suggestion-row');
    for (const q of result.followUps) {
      const btn = h(doc, 'button', 'suggestion-chip', q);
      btn.setAttribute('type', 'button');
      btn.setAttribute('data-question', String(q));
      row.appendChild(btn);
    }
    box.appendChild(row);
  }
  return box;
}

/**
 * Render a single Q&A result into a container (answer box).
 * @param {string|Element|null} container Answer container.
 * @param {Record<string, any>|null} result Q&A result.
 * @returns {void}
 */
export function renderQAResult(container, result) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  if (!result || !result.answer) {
    setSanitizedHTML(root, '<p class="empty-state">Ask a question or pick a suggestion to see an evidence-cited answer.</p>');
    return;
  }
  clear(root);
  if (result.question) {
    root.appendChild(h(doc, 'p', 'field__hint', `You asked: “${sanitizeString(result.question, 500)}”`));
  }
  root.appendChild(buildAnswerNode(doc, result));
}

/**
 * Render a full Q&A thread.
 * @param {string|Element|null} container Thread container.
 * @param {Array<{ question: string, result: Record<string, any> }>} thread Q&A turns.
 * @returns {void}
 */
export function renderQAThread(container, thread) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  const turns = Array.isArray(thread) ? thread : [];
  if (turns.length === 0) {
    setSanitizedHTML(root, '<p class="empty-state">Ask a question or pick a suggestion to see an evidence-cited answer.</p>');
    return;
  }
  clear(root);
  for (const turn of turns) {
    const wrap = h(doc, 'section', 'qa-turn');
    wrap.appendChild(h(doc, 'h4', 'qa-turn__question', `Q: ${turn.question}`));
    wrap.appendChild(buildAnswerNode(doc, turn.result || {}));
    root.appendChild(wrap);
  }
}

/**
 * Render challenge/reshape controls for each insight.
 * @param {string|Element|null} container Target container.
 * @param {Array<Record<string, any>>} resolvedInsights Resolved insights.
 * @returns {void}
 */
export function renderChallengeList(container, resolvedInsights) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  const list = Array.isArray(resolvedInsights) ? resolvedInsights : [];
  if (list.length === 0) {
    emptyState(root, 'No insights to challenge yet. Analyze the year from the Insights tab first.');
    return;
  }
  clear(root);
  const frag = doc.createDocumentFragment();
  for (const ins of list) {
    const id = String(ins.id || '');
    const status = ins.status || 'accepted';
    const item = h(doc, 'div', 'challenge-item');
    item.setAttribute('data-insight-id', id);

    const head = h(doc, 'div', 'challenge-item__head');
    head.appendChild(h(doc, 'p', 'challenge-item__title', `${id} · ${ins.title || 'Insight'}`));
    head.appendChild(badge(doc, statusLabel(status), statusVariant(status)));
    item.appendChild(head);

    const controls = h(doc, 'div', 'challenge-item__controls');

    const disagreeBtn = h(doc, 'button', 'btn btn--small btn--ghost', status === 'disagreed' ? 'Disagreed' : 'Disagree');
    disagreeBtn.setAttribute('type', 'button');
    disagreeBtn.setAttribute('data-challenge-action', 'disagree');
    disagreeBtn.setAttribute('data-insight-id', id);
    disagreeBtn.setAttribute('aria-pressed', String(status === 'disagreed'));
    controls.appendChild(disagreeBtn);

    if (status !== 'accepted') {
      const restoreBtn = h(doc, 'button', 'btn btn--small btn--secondary', 'Restore');
      restoreBtn.setAttribute('type', 'button');
      restoreBtn.setAttribute('data-challenge-action', 'restore');
      restoreBtn.setAttribute('data-insight-id', id);
      controls.appendChild(restoreBtn);
    }
    item.appendChild(controls);

    const contextInput = h(doc, 'input', 'context-input');
    contextInput.setAttribute('type', 'text');
    contextInput.setAttribute('data-context-input', id);
    contextInput.setAttribute('placeholder', 'Add context (e.g., “This month included a planned sabbatical”)');
    contextInput.setAttribute('aria-label', `Context for ${id}: ${ins.title || 'insight'}`);
    contextInput.value = ins.userContext || '';
    item.appendChild(contextInput);

    const contextBtn = h(doc, 'button', 'btn btn--small btn--secondary', 'Add Context');
    contextBtn.setAttribute('type', 'button');
    contextBtn.setAttribute('data-challenge-action', 'add-context');
    contextBtn.setAttribute('data-insight-id', id);
    item.appendChild(contextBtn);

    const weightWrap = h(doc, 'div', 'challenge-item__controls');
    const weightInput = h(doc, 'input', 'weight-input');
    weightInput.setAttribute('type', 'number');
    weightInput.setAttribute('min', '0.25');
    weightInput.setAttribute('max', '3');
    weightInput.setAttribute('step', '0.25');
    weightInput.setAttribute('data-weight-input', id);
    weightInput.setAttribute('aria-label', `Weight for ${id} (0.25 to 3)`);
    const currentWeight = ins.challenge?.weight ?? 1;
    weightInput.value = String(currentWeight);
    weightWrap.appendChild(h(doc, 'span', 'field__hint', 'Weight'));
    weightWrap.appendChild(weightInput);
    const adjustBtn = h(doc, 'button', 'btn btn--small btn--secondary', 'Adjust Weight');
    adjustBtn.setAttribute('type', 'button');
    adjustBtn.setAttribute('data-challenge-action', 'adjust-weight');
    adjustBtn.setAttribute('data-insight-id', id);
    weightWrap.appendChild(adjustBtn);
    item.appendChild(weightWrap);

    frag.appendChild(item);
  }
  root.appendChild(frag);
}

/**
 * Render the live synthesis text after challenges.
 * @param {string|Element|null} target Target container.
 * @param {string|{ summaryText?: string }|null} synthesis Synthesis text or object.
 * @returns {void}
 */
export function renderSynthesis(target, synthesis) {
  const el = resolve(target);
  if (!el) return;
  const text = typeof synthesis === 'string'
    ? synthesis
    : (synthesis && typeof synthesis.summaryText === 'string' ? synthesis.summaryText : '');
  setTextContent(el, text || 'Synthesis will appear here once insights are analyzed.');
}

/* ==========================================================================
   4. Next-Year Plan
   ========================================================================== */

/**
 * Render plan summary text.
 * @param {string|Element|null} target Target element.
 * @param {Record<string, any>|null} plan Plan.
 * @returns {void}
 */
export function renderPlanSummary(target, plan) {
  const el = resolve(target);
  if (!el) return;
  if (!plan) {
    setTextContent(el, 'No plan yet. Generate a plan from your accepted insights.');
    return;
  }
  const budget = `Planned effort: ${plan.totalPlannedHoursPerWeek ?? 0}h/week of ${plan.effortLimitHoursPerWeek ?? 0}h/week limit.`;
  setTextContent(el, `${plan.summary || ''} ${budget}`.trim());
}

/**
 * Render plan buckets (Keep / Stop / Start / Experiments).
 * @param {string|Element|null} container Target container.
 * @param {Record<string, any>|null} plan Plan.
 * @returns {void}
 */
export function renderPlanBuckets(container, plan) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  if (!plan || !plan.buckets) {
    emptyState(root, 'No plan generated yet. Choose an effort limit and generate the plan.');
    return;
  }
  clear(root);
  const order = ['keep', 'stop', 'start', 'experiments'];
  for (const key of order) {
    const meta = BUCKET_META[key];
    const col = h(doc, 'section', `plan-column plan-column--${key}`);
    col.setAttribute('aria-label', `${meta.label} actions`);
    const title = h(doc, 'h3', 'plan-column__title');
    title.appendChild(badge(doc, meta.label, key));
    const items = Array.isArray(plan.buckets[key]) ? plan.buckets[key] : [];
    title.appendChild(h(doc, 'span', 'count-pill', String(items.length)));
    col.appendChild(title);
    col.appendChild(h(doc, 'p', 'plan-column__desc', meta.description));

    if (items.length === 0) {
      col.appendChild(h(doc, 'p', 'field__hint', 'Nothing planned in this bucket.'));
    } else {
      for (const action of items) {
        const card = h(doc, 'article', 'action-card');
        card.setAttribute('data-action-id', String(action.id || ''));
        card.appendChild(h(doc, 'h4', 'action-card__title', action.title || ''));
        card.appendChild(h(doc, 'p', 'action-card__rationale', action.rationale || ''));
        const metaRow = h(doc, 'div', 'action-card__meta');
        metaRow.appendChild(h(doc, 'span', 'action-card__effort', `${action.effortHoursPerWeek ?? 0}h/wk`));
        metaRow.appendChild(badge(doc, action.confidence || 'Thin Evidence', confidenceVariant(action.confidence)));
        if (action.quarterFocus) metaRow.appendChild(badge(doc, action.quarterFocus, 'offline'));
        metaRow.appendChild(h(doc, 'span', 'field__hint', action.cadence || ''));
        for (const id of Array.isArray(action.evidenceIds) ? action.evidenceIds : []) {
          metaRow.appendChild(chip(doc, id));
        }
        card.appendChild(metaRow);
        col.appendChild(card);
      }
    }
    root.appendChild(col);
  }
}

/**
 * Render Q1–Q4 quarterly milestones.
 * @param {string|Element|null} container Target container.
 * @param {Record<string, any>|null} plan Plan.
 * @returns {void}
 */
export function renderPlanQuarters(container, plan) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  if (!plan || !plan.quarters) {
    emptyState(root, 'Quarterly milestones will appear after the plan is generated.');
    return;
  }
  clear(root);
  for (const quarter of ['Q1', 'Q2', 'Q3', 'Q4']) {
    const milestones = Array.isArray(plan.quarters[quarter]) ? plan.quarters[quarter] : [];
    const card = h(doc, 'div', 'quarter-card');
    card.appendChild(h(doc, 'h4', '', quarter));
    if (milestones.length === 0) {
      card.appendChild(h(doc, 'p', 'field__hint', 'No milestone set.'));
    } else {
      const ul = h(doc, 'ul', '');
      for (const ms of milestones) {
        const li = h(doc, 'li', '');
        li.appendChild(h(doc, 'strong', '', ms.title || ''));
        if (ms.detail) li.appendChild(h(doc, 'span', '', ` — ${ms.detail}`));
        ul.appendChild(li);
      }
      card.appendChild(ul);
    }
    root.appendChild(card);
  }
}

/**
 * Render plan guardrails into a list container.
 * @param {string|Element|null} target List element.
 * @param {string[]} guardrails Guardrail lines.
 * @returns {void}
 */
export function renderPlanGuardrails(target, guardrails) {
  const el = resolve(target);
  if (!el) return;
  const doc = docOf(el);
  if (!doc) return;
  clear(el);
  const list = Array.isArray(guardrails) ? guardrails : [];
  if (list.length === 0) {
    el.appendChild(h(doc, 'li', '', 'Guardrails appear after the plan is generated.'));
    return;
  }
  for (const g of list) el.appendChild(h(doc, 'li', '', g));
}

/**
 * Render excluded (disagreed) insights.
 * @param {string|Element|null} container Target container.
 * @param {Array<{ insightId: string, title: string, reason: string }>} excluded Excluded insights.
 * @returns {void}
 */
export function renderPlanExcluded(container, excluded) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  const list = Array.isArray(excluded) ? excluded : [];
  if (list.length === 0) {
    emptyState(root, 'No insights were disagreed — nothing excluded from this plan.');
    return;
  }
  clear(root);
  const ul = h(doc, 'ul', '');
  for (const ex of list) {
    ul.appendChild(h(doc, 'li', '', `${ex.insightId}: ${ex.title} — ${ex.reason}`));
  }
  root.appendChild(ul);
}

/**
 * Render every plan section at once.
 * @param {Record<string, string|Element|null>} map Element map (`summary`, `buckets`, `quarters`, `guardrails`, `excluded`).
 * @param {Record<string, any>|null} plan Plan.
 * @returns {void}
 */
export function renderPlan(map, plan) {
  const m = map || {};
  renderPlanSummary(m.summary, plan);
  renderPlanBuckets(m.buckets, plan);
  renderPlanQuarters(m.quarters, plan);
  renderPlanGuardrails(m.guardrails, plan ? plan.guardrails : []);
  renderPlanExcluded(m.excluded, plan ? plan.excluded : []);
}

/* ==========================================================================
   5. Shareable Story
   ========================================================================== */

/**
 * Render the live Redaction Audit badge row.
 * @param {string|Element|null} container Target container.
 * @param {Record<string, any>|null} audit Redaction audit.
 * @returns {void}
 */
export function renderStoryAudit(container, audit) {
  const root = resolve(container);
  if (!root) return;
  const doc = docOf(root);
  if (!doc) return;
  clear(root);
  if (!audit) {
    root.appendChild(badge(doc, 'Redaction Audit', 'private'));
    root.appendChild(h(doc, 'span', '', 'No story generated yet. Private entries removed: 0.'));
    return;
  }
  root.appendChild(badge(doc, 'Redaction Audit', 'private'));
  root.appendChild(badge(doc, `Private removed: ${Number(audit.privateEntriesRemoved) || 0}`, 'danger'));
  root.appendChild(badge(doc, `Public used: ${Number(audit.publicEntriesUsed) || 0}`, 'public'));
  root.appendChild(badge(doc, `Insights excluded: ${Number(audit.excludedInsights) || 0}`, 'warning'));
  root.appendChild(badge(doc, `Inline redactions: ${Number(audit.redactedMentions) || 0}`, 'offline'));
  root.appendChild(badge(
    doc,
    audit.verified ? 'Leak check passed' : 'Leak check warning',
    audit.verified ? 'strong' : 'thin'
  ));
  root.appendChild(h(doc, 'span', '', audit.auditLabel || ''));
}

/**
 * Render the story preview card, Markdown export, and audit.
 * @param {Record<string, any>|null} story Story result from buildStory.
 * @param {Record<string, string|Element|null>} [elements] Element map (`preview`, `markdown`, `audit`).
 * @returns {void}
 */
export function renderStory(story, elements = {}) {
  const preview = resolve(elements.preview);
  const markdown = resolve(elements.markdown);
  const auditEl = resolve(elements.audit);

  if (preview) {
    if (!story || !story.html) {
      setSanitizedHTML(preview, '<p class="empty-state">Build the story to preview the printable card here.</p>');
    } else {
      // story.html is generated by story-engine with all dynamic text escaped;
      // sanitizeHTML adds a second allowlist pass as defense in depth.
      setSanitizedHTML(preview, story.html);
    }
  }
  if (markdown) {
    const md = story && typeof story.markdown === 'string' ? story.markdown : '';
    if ('value' in markdown) markdown.value = md;
    else setTextContent(markdown, md);
  }
  if (auditEl) renderStoryAudit(auditEl, story ? story.audit : null);
}

/**
 * Render the AI mode badge in the header.
 * @param {string|Element|null} target Badge element.
 * @param {{ keyConfigured?: boolean, mode?: string }|null} status AI status.
 * @returns {void}
 */
export function renderAIModeBadge(target, status) {
  const el = resolve(target);
  if (!el) return;
  const configured = Boolean(status && status.keyConfigured);
  el.className = `badge ${configured ? 'badge--gemini' : 'badge--offline'}`;
  el.textContent = configured ? 'Gemini + offline' : 'Offline engine';
}

/**
 * Render the API key modal status line.
 * @param {string|Element|null} target Status element.
 * @param {{ keyConfigured?: boolean, maskedKey?: string, model?: string }|null} status AI status.
 * @returns {void}
 */
export function renderKeyStatus(target, status) {
  const el = resolve(target);
  if (!el) return;
  const configured = Boolean(status && status.keyConfigured);
  el.className = `key-status${configured ? ' is-configured' : ''}`;
  el.textContent = configured
    ? `Key configured in page memory (${status.maskedKey}) · model ${status.model}. Never persisted.`
    : 'No key configured — offline heuristic engine active.';
}

/**
 * Helper: build an escrowed effort summary string (used in tests/status lines).
 * @param {Record<string, any>|null} plan Plan.
 * @returns {string} Effort summary.
 */
export function formatPlanEffort(plan) {
  if (!plan) return '0h/week';
  const planned = sanitizeNumber(plan.totalPlannedHoursPerWeek, { min: 0, max: 1000, fallback: 0, decimals: 2 });
  const limit = sanitizeNumber(plan.effortLimitHoursPerWeek, { min: 0, max: 1000, fallback: 0, decimals: 2 });
  return `${planned}h/week of ${limit}h/week limit`;
}
