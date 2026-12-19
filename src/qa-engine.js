/**
 * @file Offline intent-based Q&A and challenge/reshape state for YearLens Studio.
 * Answers freeform year questions deterministically with evidence citations,
 * and applies user challenges (disagree / add context / adjust weight) to insights.
 */

import { CATEGORIES, MONTHS, PRIVACY } from './constants.js';
import { sanitizeString, sanitizeNumber, escapeHTML } from './security.js';
import { analyzeYear, computeConfidence, summarizeConfidence } from './reflection-engine.js';

/**
 * @typedef {'accepted'|'disagreed'|'context-added'|'weight-adjusted'} ChallengeStatus
 */

/**
 * @typedef {object} ChallengeRecord
 * @property {ChallengeStatus} status Current status.
 * @property {'disagree'|'add-context'|'adjust-weight'|'restore'} action Last action.
 * @property {number} weight Weight in [0.25, 3]; ignored (effectively 0) when disagreed.
 * @property {string} context User-supplied context note.
 * @property {number} updatedAt Epoch ms.
 */

/**
 * @typedef {Record<string, ChallengeRecord>} ChallengeState
 */

/**
 * @typedef {object} ResolvedInsight
 * @property {string} id Insight ID.
 * @property {string} type Insight type.
 * @property {string} title Title.
 * @property {string} summary Original summary.
 * @property {string} displaySummary Summary with user context appended.
 * @property {string[]} evidenceIds Evidence IDs.
 * @property {string[]} dates Dates.
 * @property {'Strong'|'Moderate'|'Thin Evidence'} confidence Confidence label.
 * @property {number} confidenceScore Confidence score.
 * @property {ChallengeStatus} status Challenge status ('accepted' by default).
 * @property {number} effectiveWeight Effective weight (0 when disagreed).
 * @property {boolean} accepted True when not disagreed and weight > 0.
 * @property {string} userContext User context note.
 * @property {ChallengeRecord|null} challenge Raw challenge record.
 */

/**
 * @typedef {object} QAContext
 * @property {Array<Record<string, any>>} [entries] Evidence entries.
 * @property {Array<Record<string, any>>} [insights] Insights.
 * @property {Record<string, any>|null} [reflection] Precomputed reflection report.
 * @property {ChallengeState} [challenges] Challenge state.
 * @property {Record<string, any>|null} [plan] Generated plan.
 * @property {boolean} [includePrivate=true] Include private entries in personal Q&A.
 */

/**
 * @typedef {object} QAResult
 * @property {string} question Sanitized question.
 * @property {string} intent Matched intent ID.
 * @property {string} intentLabel Human-readable intent label.
 * @property {string} answer Plain-text grounded answer.
 * @property {string[]} evidenceIds Cited evidence IDs.
 * @property {Array<{ id: string, date: string|null, monthLabel: string, snippet: string }>} evidence Evidence references.
 * @property {'Strong'|'Moderate'|'Thin Evidence'} confidence Confidence of the answer.
 * @property {string[]} suggestions Suggested follow-up questions.
 * @property {string[]} followUps Follow-up prompts.
 * @property {boolean} offline Always true for this engine.
 */

/** Valid challenge actions. */
export const CHALLENGE_ACTIONS = Object.freeze(['disagree', 'add-context', 'adjust-weight', 'restore']);

/** Default question suggestions shown in the Ask tab. */
export const DEFAULT_QUESTIONS = Object.freeze([
  'Which months drained me most, and why?',
  'Where did I spend the most energy for the least return?',
  'What were my turning points this year?',
  'What patterns kept repeating?',
  'What might I be blind to?',
  'How much did I spend or earn by category?',
  'What went well that I should keep?',
  'What is my next-year plan?',
]);

/**
 * Create an empty challenge state.
 * @returns {ChallengeState} Empty state.
 */
export function createChallengeState() {
  return {};
}

/**
 * Normalize a challenge state defensively.
 * @param {unknown} state Candidate state.
 * @returns {ChallengeState} Clean state.
 */
export function normalizeChallengeState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
  /** @type {ChallengeState} */
  const out = {};
  for (const [id, rec] of Object.entries(/** @type {Record<string, unknown>} */ (state))) {
    if (!rec || typeof rec !== 'object') continue;
    const r = /** @type {Record<string, unknown>} */ (rec);
    const status = ['accepted', 'disagreed', 'context-added', 'weight-adjusted'].includes(String(r.status))
      ? /** @type {ChallengeStatus} */ (r.status)
      : 'accepted';
    const action = CHALLENGE_ACTIONS.includes(/** @type {any} */ (r.action))
      ? /** @type {ChallengeRecord['action']} */ (r.action)
      : 'restore';
    out[sanitizeString(id, 60)] = {
      status,
      action,
      weight: sanitizeNumber(r.weight, { min: 0.25, max: 3, fallback: 1, decimals: 2 }),
      context: sanitizeString(r.context, 600),
      updatedAt: Number.isFinite(r.updatedAt) ? Number(r.updatedAt) : Date.now(),
    };
  }
  return out;
}

/**
 * Apply a challenge/reshape action to an insight without mutating inputs.
 * - `disagree`: excludes the insight from synthesis/plan (effective weight 0).
 * - `add-context`: stores user context alongside the insight.
 * - `adjust-weight`: changes weight in [0.25, 3].
 * - `restore`: clears the challenge back to accepted.
 * @param {ChallengeState} challenges Current state.
 * @param {string} insightId Insight ID.
 * @param {'disagree'|'add-context'|'adjust-weight'|'restore'} action Action.
 * @param {{ context?: string, weight?: number }} [payload] Payload.
 * @returns {{ ok: boolean, challenges: ChallengeState, error: string|null, record: ChallengeRecord|null }} Updated state.
 */
export function applyChallenge(challenges, insightId, action, payload = {}) {
  const id = sanitizeString(insightId, 60);
  if (!id) return { ok: false, challenges: normalizeChallengeState(challenges), error: 'Missing insight ID.', record: null };
  if (!CHALLENGE_ACTIONS.includes(action)) {
    return { ok: false, challenges: normalizeChallengeState(challenges), error: `Unknown action: ${action}`, record: null };
  }
  const next = { ...normalizeChallengeState(challenges) };
  const previous = next[id] || null;

  if (action === 'restore') {
    delete next[id];
    return { ok: true, challenges: next, error: null, record: null };
  }

  const prevWeight = previous?.weight ?? 1;
  const prevContext = previous?.context ?? '';
  /** @type {ChallengeRecord} */
  let record;
  if (action === 'disagree') {
    record = {
      status: 'disagreed',
      action,
      weight: prevWeight,
      context: prevContext,
      updatedAt: Date.now(),
    };
  } else if (action === 'add-context') {
    const context = sanitizeString(payload.context, 600);
    record = {
      status: 'context-added',
      action,
      weight: prevWeight,
      context,
      updatedAt: Date.now(),
    };
  } else {
    const weight = sanitizeNumber(payload.weight, { min: 0.25, max: 3, fallback: prevWeight, decimals: 2 });
    record = {
      status: 'weight-adjusted',
      action,
      weight,
      context: prevContext,
      updatedAt: Date.now(),
    };
  }
  next[id] = record;
  return { ok: true, challenges: next, error: null, record };
}

/**
 * Resolve insights with applied challenge state.
 * @param {Array<Record<string, any>>} insights Insights.
 * @param {ChallengeState} [challenges] Challenge state.
 * @returns {ResolvedInsight[]} Resolved insights.
 */
export function resolveInsights(insights, challenges = {}) {
  const state = normalizeChallengeState(challenges);
  const list = Array.isArray(insights) ? insights : [];
  return list.map((ins) => {
    const record = state[ins.id] || null;
    const status = /** @type {ChallengeStatus} */ (record ? record.status : 'accepted');
    const weight = record ? record.weight : 1;
    const effectiveWeight = status === 'disagreed' ? 0 : weight;
    const userContext = record ? record.context : '';
    const displaySummary = userContext
      ? `${sanitizeString(ins.summary, 2000)} User context: ${userContext}`
      : sanitizeString(ins.summary, 2000);
    return {
      id: String(ins.id || ''),
      type: String(ins.type || 'pattern'),
      title: sanitizeString(ins.title, 200),
      summary: sanitizeString(ins.summary, 2000),
      displaySummary,
      evidenceIds: Array.isArray(ins.evidenceIds) ? [...ins.evidenceIds] : [],
      dates: Array.isArray(ins.dates) ? [...ins.dates] : [],
      confidence: /** @type {ResolvedInsight['confidence']} */ (ins.confidence || 'Thin Evidence'),
      confidenceScore: Number(ins.confidenceScore) || 0,
      status,
      effectiveWeight,
      accepted: status !== 'disagreed' && effectiveWeight > 0,
      userContext,
      challenge: record,
    };
  });
}

/**
 * Build a synthesis summary reflecting challenges.
 * @param {ResolvedInsight[]} resolved Resolved insights.
 * @returns {{ accepted: ResolvedInsight[], disputed: ResolvedInsight[], contextAdded: ResolvedInsight[], adjusted: ResolvedInsight[], topInsights: ResolvedInsight[], summaryText: string }} Synthesis.
 */
export function buildSynthesis(resolved) {
  const list = Array.isArray(resolved) ? resolved : [];
  const accepted = list.filter((r) => r.accepted);
  const disputed = list.filter((r) => r.status === 'disagreed');
  const contextAdded = list.filter((r) => r.status === 'context-added');
  const adjusted = list.filter((r) => r.status === 'weight-adjusted');
  const ranked = [...accepted].sort((a, b) => (b.effectiveWeight * b.confidenceScore) - (a.effectiveWeight * a.confidenceScore));
  const topInsights = ranked.slice(0, 3);
  const parts = [];
  parts.push(`${accepted.length} of ${list.length} insights active after review.`);
  if (disputed.length) parts.push(`Disagreed (excluded from plan): ${disputed.map((r) => `${r.id} "${r.title}"`).join('; ')}.`);
  if (contextAdded.length) parts.push(`Context added to: ${contextAdded.map((r) => r.id).join(', ')}.`);
  if (adjusted.length) parts.push(`Weight adjusted for: ${adjusted.map((r) => `${r.id} ×${r.effectiveWeight}`).join(', ')}.`);
  if (topInsights.length) {
    parts.push(`Top synthesis: ${topInsights.map((r) => `${r.title} [${r.evidenceIds.join(', ')}]`).join(' | ')}.`);
  } else {
    parts.push('No accepted insights remain — plan generation will fall back to cautious defaults.');
  }
  return { accepted, disputed, contextAdded, adjusted, topInsights, summaryText: parts.join(' ') };
}

/**
 * Build compact evidence references from entries.
 * @param {Array<Record<string, any>>} entries Entries.
 * @param {number} [limit=5] Limit.
 * @returns {Array<{ id: string, date: string|null, monthLabel: string, snippet: string }>} Refs.
 */
function evidenceRefs(entries, limit = 5) {
  return entries.slice(0, limit).map((e) => ({
    id: String(e.id || ''),
    date: e.date || null,
    monthLabel: e.monthLabel || 'Undated',
    snippet: sanitizeString(e.text, 140),
  }));
}

/**
 * Tokenize a question into meaningful lowercase terms.
 * @param {string} question Question.
 * @returns {string[]} Tokens.
 */
function tokenize(question) {
  const stop = new Set(['what', 'which', 'where', 'when', 'why', 'how', 'did', 'do', 'does', 'the', 'and', 'for', 'with', 'most', 'least', 'me', 'my', 'i', 'a', 'an', 'of', 'to', 'in', 'on', 'about', 'year', 'was', 'were', 'is', 'are', 'that', 'this', 'it', 'at', 'by', 'from', 'or', 'have', 'has', 'had', 'am', 'should', 'would', 'could']);
  return String(question || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ''))
    .filter((t) => t.length >= 3 && !stop.has(t));
}

/**
 * Match a question to the best offline intent.
 * @param {string} question Question text.
 * @returns {{ intent: string, label: string, score: number }} Intent match.
 */
export function matchIntent(question) {
  const q = String(question || '').toLowerCase();
  /**
   * @type {Array<{ id: string, label: string, patterns: RegExp[] }>}
   */
  const intents = [
    { id: 'drain-months', label: 'Drain & low-energy months', patterns: [/drain/, /exhaust/, /burn(ed|t)?\s*out/, /tired/, /lowest|worst|hardest|down/, /why.*(bad|hard|low|drain)/] },
    { id: 'peak-months', label: 'Peak & best months', patterns: [/peak/, /best month/, /happiest|highest|most (positive|energy|energized)/, /went well|went best/, /favorite month/] },
    { id: 'effort-return', label: 'Effort vs. satisfaction', patterns: [/effort/, /return/, /least (return|reward|satisfaction)/, /over-?index/, /spent? (most|too much) energy/, /worth it/, /time.*(waste|return)/, /hours?.*(return|happy|satisfaction)/] },
    { id: 'turning-points', label: 'Turning points', patterns: [/turning point/, /pivot/, /milestone/, /biggest change/, /breakthrough/] },
    { id: 'patterns', label: 'Recurring patterns', patterns: [/pattern/, /repeat/, /recurring/, /kept? happening/, /theme/, /trend/] },
    { id: 'blind-spots', label: 'Blind spots', patterns: [/blind ?spot/, /blind to/, /overlook/, /miss(ed|ing)?/, /neglect/, /ignoring/] },
    { id: 'abandoned', label: 'Started vs. abandoned goals', patterns: [/abandon/, /quit|stopped/, /gave up/, /unfinished/, /failed goal/, /started.*(finish|follow|quit|drop)/] },
    { id: 'money', label: 'Money & spending', patterns: [/money/, /spend|spent|spending/, /cost|expense/, /budget/, /finance|financial/, /dollar|\$|amount/] },
    { id: 'hours', label: 'Time & hours', patterns: [/hours?/, /how much time/, /time spent|invested/] },
    { id: 'thin-evidence', label: 'Data gaps & thin evidence', patterns: [/thin evidence/, /gap/, /missing/, /no data/, /enough evidence/, /reliable/] },
    { id: 'privacy', label: 'Privacy summary', patterns: [/private|privacy|redact|secret/] },
    { id: 'plan', label: 'Next-year plan', patterns: [/next[- ]year/, /\bplan\b/, /should i (do|start|stop|keep)/, /action/, /goal/] },
    { id: 'summary', label: 'Year overview', patterns: [/summar(y|ize|ise)/, /overview/, /whole year/, /how was (my|the) year/, /tell me about/] },
  ];

  let best = { intent: 'summary', label: 'Year overview', score: 0 };
  for (const intent of intents) {
    let score = 0;
    for (const pattern of intent.patterns) {
      if (pattern.test(q)) score += 1;
    }
    if (score > best.score) best = { intent: intent.id, label: intent.label, score };
  }
  if (/drain/.test(q) && /month/.test(q)) return { intent: 'drain-months', label: 'Drain & low-energy months', score: 3 };
  if (/effort/.test(q) && /(least|low|return)/.test(q)) return { intent: 'effort-return', label: 'Effort vs. satisfaction', score: 3 };
  if (best.score === 0) return { intent: 'fallback', label: 'Evidence search', score: 0 };
  return best;
}

/**
 * Compute month entry slices from raw entries.
 * @param {Array<Record<string, any>>} entries Entries.
 * @param {number} month Month 1–12.
 * @returns {Array<Record<string, any>>} Entries in month.
 */
function entriesForMonth(entries, month) {
  return entries.filter((e) => e.month === month);
}

/**
 * Find the top drain reason words in a set of entries.
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {string[]} Reasons.
 */
function drainWords(entries) {
  const counts = new Map();
  for (const e of entries) {
    for (const w of e.sentiment?.negativeHits || []) counts.set(w, (counts.get(w) || 0) + 1);
  }
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w);
}

/**
 * Note challenge state affecting an insight in an answer.
 * @param {ResolvedInsight[]} resolved Resolved insights.
 * @param {string[]} types Insight types relevant to the answer.
 * @returns {string} Suffix note or ''.
 */
function challengeNote(resolved, types) {
  const relevant = resolved.filter((r) => types.includes(r.type) && r.status !== 'accepted');
  if (relevant.length === 0) return '';
  return ' ' + relevant.map((r) => {
    if (r.status === 'disagreed') return `You marked ${r.id} as Disagree, so that conclusion is excluded from your plan.`;
    if (r.status === 'context-added') return `You added context to ${r.id}: "${r.userContext}".`;
    return `You adjusted ${r.id} weight to ×${r.effectiveWeight}.`;
  }).join(' ');
}

/**
 * Answer a freeform year question offline with evidence citations.
 * @param {string} question User question.
 * @param {QAContext|Array<Record<string, any>>} [context] Context or entries array.
 * @returns {QAResult} Grounded answer.
 */
export function answerQuestion(question, context = {}) {
  const cleanQuestion = sanitizeString(question, 500);
  const ctx = Array.isArray(context) ? { entries: context } : (context || {});
  const includePrivate = ctx.includePrivate !== false;
  const allEntries = Array.isArray(ctx.entries) ? ctx.entries : [];
  const entries = allEntries.filter((e) => includePrivate || !e.private);
  const reflection = ctx.reflection || analyzeYear(entries, { includePrivate: true });
  const insights = Array.isArray(ctx.insights) ? ctx.insights : reflection.insights || [];
  const resolved = resolveInsights(insights, ctx.challenges || {});
  const challenges = ctx.challenges || {};
  const match = matchIntent(cleanQuestion);

  /** @type {Array<Record<string, any>>} */
  let supporting = [];
  let answer = '';
  let strength = 0.7;
  let confidenceOverride = null;

  /**
   * Build a QAResult from gathered pieces.
   * @param {string[]} [extraEvidenceIds] Additional IDs.
   * @returns {QAResult} Result.
   */
  const finish = (extraEvidenceIds = []) => {
    const refs = evidenceRefs(supporting, 6);
    const ids = Array.from(new Set([...refs.map((r) => r.id), ...extraEvidenceIds.filter(Boolean)]));
    const measured = computeConfidence(supporting.length, strength);
    const confidence = confidenceOverride || measured.label;
    return {
      question: cleanQuestion,
      intent: match.intent,
      intentLabel: match.label,
      answer: answer.trim(),
      evidenceIds: ids,
      evidence: refs,
      confidence,
      suggestions: DEFAULT_QUESTIONS.slice(0, 4),
      followUps: buildFollowUps(match.intent),
      offline: true,
    };
  };

  const emptyAnswer = (msg) => {
    answer = msg;
    confidenceOverride = 'Thin Evidence';
    supporting = [];
  };

  switch (match.intent) {
    case 'drain-months': {
      const drainInsights = resolved.filter((r) => r.type === 'drain-month' && r.accepted);
      const drainMonths = reflection.drainMonths || [];
      if (drainMonths.length === 0) {
        const lowest = [...(reflection.monthStats || [])].filter((m) => m.count > 0).sort((a, b) => a.avgSentiment - b.avgSentiment)[0];
        if (!lowest) {
          emptyAnswer('There is no monthly evidence to identify a draining month yet. Import dated entries first — I will not invent a pattern.');
          break;
        }
        supporting = entriesForMonth(entries, lowest.month);
        confidenceOverride = 'Thin Evidence';
        answer = `No month had clearly negative sentiment in the evidence. The lowest month was ${lowest.label} (average sentiment ${lowest.avgSentiment} across ${lowest.count} ${lowest.count === 1 ? 'entry' : 'entries'}), which is weak evidence — treat it as a question to check, not a conclusion. Cited: ${supporting.map((e) => e.id).join(', ') || 'none'}.`;
        break;
      }
      const top = drainMonths[0];
      const monthEntries = entriesForMonth(entries, top.month);
      const reasons = drainWords(monthEntries);
      supporting = monthEntries;
      strength = Math.min(1, Math.abs(top.avgSentiment) + 0.2);
      const related = drainInsights[0];
      const why = reasons.length ? `The main drain signals were ${reasons.map((r) => `"${r}"`).join(', ')}.` : 'The entries in that month carry more negative than positive language.';
      const cite = monthEntries.slice(0, 6).map((e) => `${e.id}${e.date ? ` (${e.date})` : ''}`).join(', ');
      answer = [
        `${top.label} drained you most: average sentiment ${top.avgSentiment} across ${top.count} ${top.count === 1 ? 'entry' : 'entries'} (${top.hours}h logged).`,
        why,
        `Evidence: ${cite}.`,
        drainMonths.length > 1 ? `Runner-up: ${drainMonths[1].label} (${drainMonths[1].avgSentiment}).` : '',
        related ? `Confidence: ${related.confidence} (${related.sampleSize} supporting entries).` : '',
        challengeNote(resolved, ['drain-month']),
      ].filter(Boolean).join(' ');
      break;
    }

    case 'peak-months': {
      const peaks = reflection.peakMonths || [];
      if (peaks.length === 0) {
        emptyAnswer('No month had clearly positive sentiment in the evidence so far. Add more dated entries so a real peak can be detected.');
        break;
      }
      const top = peaks[0];
      const monthEntries = entriesForMonth(entries, top.month);
      supporting = monthEntries;
      strength = Math.min(1, Math.abs(top.avgSentiment) + 0.2);
      const wins = Array.from(new Set(monthEntries.flatMap((e) => e.sentiment?.positiveHits || []))).slice(0, 4);
      answer = [
        `Your peak month was ${top.label}: average sentiment +${top.avgSentiment} across ${top.count} ${top.count === 1 ? 'entry' : 'entries'}.`,
        wins.length ? `Positive signals: ${wins.map((w) => `"${w}"`).join(', ')}.` : '',
        `Evidence: ${monthEntries.slice(0, 6).map((e) => e.id).join(', ')}.`,
        peaks.length > 1 ? `Also strong: ${peaks[1].label} (+${peaks[1].avgSentiment}).` : '',
        challengeNote(resolved, ['peak-month']),
      ].filter(Boolean).join(' ');
      break;
    }

    case 'effort-return': {
      const stats = (reflection.categoryStats || []).filter((c) => c.count > 0);
      if (stats.length === 0) {
        emptyAnswer('There is no effort data (hours) to compare against satisfaction yet.');
        break;
      }
      const totalHours = stats.reduce((s, c) => s + c.hours, 0);
      if (totalHours <= 0) {
        emptyAnswer('No hours were logged in the evidence, so effort cannot be compared with satisfaction. Include an hours column or phrase entries with time spent.');
        break;
      }
      const ranked = [...stats].filter((c) => c.hours > 0).sort((a, b) => (b.hours / totalHours) - b.avgSentiment - ((a.hours / totalHours) - a.avgSentiment));
      const worst = ranked[0];
      const share = Math.round((worst.hours / totalHours) * 100);
      const catEntries = entries.filter((e) => e.category === worst.category);
      supporting = catEntries;
      strength = Math.max(0.3, (worst.hours / totalHours));
      const mismatch = resolved.find((r) => r.type === 'effort-mismatch' && r.accepted);
      answer = [
        `${worst.label} took ${worst.hours}h (${share}% of your logged ${totalHours}h) across ${worst.count} entries, but averaged only ${worst.avgSentiment} sentiment.`,
        worst.avgSentiment <= 0.15
          ? 'That is your clearest high-effort / low-return area.'
          : 'It returns decent satisfaction, so the effort is not wasted — just dominant.',
        `Evidence: ${catEntries.slice(0, 6).map((e) => e.id).join(', ')}.`,
        mismatch ? `Linked insight: ${mismatch.title} (${mismatch.confidence}).` : '',
        challengeNote(resolved, ['effort-mismatch']),
      ].filter(Boolean).join(' ');
      break;
    }

    case 'turning-points': {
      const tps = reflection.turningPoints || [];
      if (tps.length === 0) {
        emptyAnswer('No turning-point language was found in your entries. Try adding entries that describe changes, launches, decisions, or milestones.');
        break;
      }
      supporting = tps.map((tp) => entries.find((e) => e.id === tp.id)).filter(Boolean);
      strength = Math.min(1, 0.5 + tps.length * 0.15);
      answer = `Detected ${tps.length} turning point${tps.length === 1 ? '' : 's'}: ${tps.map((tp) => `${tp.id} on ${tp.monthLabel} — "${sanitizeString(tp.text, 90)}" (cues: ${tp.reasons.join(', ')})`).join('; ')}.`;
      break;
    }

    case 'patterns': {
      const patterns = resolved.filter((r) => (r.type === 'recurring-pattern' || r.type === 'abandoned-goal' || r.type === 'effort-mismatch') && r.accepted);
      if (patterns.length === 0) {
        emptyAnswer('No recurring pattern meets the evidence threshold yet. More entries across different months would make patterns detectable.');
        break;
      }
      supporting = entries.filter((e) => patterns.some((p) => p.evidenceIds.includes(e.id)));
      strength = 0.75;
      answer = patterns.slice(0, 3).map((p) => `${p.title} (${p.confidence}): ${p.displaySummary}`).join(' ');
      break;
    }

    case 'blind-spots': {
      const blind = resolved.filter((r) => r.type === 'blind-spot' && r.accepted);
      if (blind.length === 0 && (reflection.blindSpots || []).length === 0) {
        emptyAnswer('No blind spot is flagged from the current evidence. That does not prove there are none — months without entries could hide them.');
        break;
      }
      supporting = blind.length
        ? entries.filter((e) => blind.some((b) => b.evidenceIds.includes(e.id)))
        : entries.slice(0, 5);
      strength = 0.5;
      confidenceOverride = blind.some((b) => b.confidence === 'Thin Evidence') || blind.length === 0 ? 'Thin Evidence' : null;
      answer = blind.length
        ? blind.map((b) => `${b.displaySummary} (Confidence: ${b.confidence}; evidence: ${b.evidenceIds.join(', ') || 'none'}).`).join(' ')
        : `Possible gaps noticed: ${reflection.blindSpots.join('; ')}. These are hypotheses, not conclusions.`;
      break;
    }

    case 'abandoned': {
      const abandoned = resolved.filter((r) => r.type === 'abandoned-goal');
      if (abandoned.length === 0) {
        emptyAnswer('No started-then-abandoned goal was detected in the evidence. If you did drop something, log it with words like "stopped", "quit", or tag it "abandoned".');
        break;
      }
      supporting = entries.filter((e) => abandoned.some((a) => a.evidenceIds.includes(e.id)));
      strength = 0.8;
      answer = abandoned.filter((a) => a.accepted).map((a) => `${a.displaySummary} (${a.confidence}; evidence: ${a.evidenceIds.join(', ')}).`).join(' ') || 'All abandoned-goal insights were marked Disagree and are excluded.';
      break;
    }

    case 'money': {
      const moneyEntries = entries.filter((e) => typeof e.amount === 'number' && e.amount !== 0);
      if (moneyEntries.length === 0) {
        emptyAnswer('No monetary amounts were found in the evidence. Add an amount/cost column to entries to analyze spending.');
        break;
      }
      const byCat = new Map();
      for (const e of moneyEntries) byCat.set(e.category, (byCat.get(e.category) || 0) + e.amount);
      const sorted = Array.from(byCat.entries()).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
      const total = moneyEntries.reduce((s, e) => s + e.amount, 0);
      const topCat = sorted[0];
      supporting = moneyEntries.filter((e) => e.category === topCat[0]);
      strength = Math.min(1, 0.45 + moneyEntries.length * 0.08);
      const catLabel = CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (topCat[0])]?.label || topCat[0];
      answer = [
        `Logged amounts total ${formatMoney(total)} across ${moneyEntries.length} entries.`,
        `Biggest category: ${catLabel} at ${formatMoney(topCat[1])}.`,
        sorted.length > 1 ? `Breakdown: ${sorted.slice(0, 4).map(([c, v]) => `${CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (c)]?.label || c} ${formatMoney(v)}`).join(', ')}.` : '',
        `Evidence: ${moneyEntries.slice(0, 6).map((e) => e.id).join(', ')}.`,
      ].filter(Boolean).join(' ');
      break;
    }

    case 'hours': {
      const hourEntries = entries.filter((e) => e.hours > 0);
      if (hourEntries.length === 0) {
        emptyAnswer('No hours were logged in the evidence.');
        break;
      }
      const total = hourEntries.reduce((s, e) => s + e.hours, 0);
      const byCat = new Map();
      for (const e of hourEntries) byCat.set(e.category, (byCat.get(e.category) || 0) + e.hours);
      const sorted = Array.from(byCat.entries()).sort((a, b) => b[1] - a[1]);
      const topCat = sorted[0];
      supporting = hourEntries.filter((e) => e.category === topCat[0]);
      strength = Math.min(1, 0.45 + hourEntries.length * 0.08);
      const label = CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (topCat[0])]?.label || topCat[0];
      answer = `You logged ${total}h total across ${hourEntries.length} entries. ${label} received the most time: ${topCat[1]}h (${Math.round((topCat[1] / total) * 100)}%). Evidence: ${supporting.slice(0, 6).map((e) => e.id).join(', ')}.`;
      break;
    }

    case 'thin-evidence': {
      const thinInsight = resolved.find((r) => r.type === 'thin-evidence');
      const monthStats = reflection.monthStats || [];
      const missing = [];
      for (let m = 1; m <= 12; m += 1) {
        if (!monthStats.some((s) => s.month === m)) missing.push(MONTHS[m - 1]);
      }
      supporting = entries.slice(0, 4);
      confidenceOverride = 'Thin Evidence';
      answer = [
        `Evidence coverage: ${Math.round((reflection.coverageRatio || 0) * 100)}% of months have adequate data (${entries.length} entries total).`,
        missing.length ? `No entries at all for: ${missing.join(', ')}.` : '',
        thinInsight ? thinInsight.displaySummary : '',
        (reflection.blindSpots || []).length ? `Blind spot flags: ${reflection.blindSpots.join('; ')}.` : '',
      ].filter(Boolean).join(' ');
      break;
    }

    case 'privacy': {
      const privateEntries = entries.filter((e) => e.private);
      const hints = entries.filter((e) => PRIVACY.SENSITIVE_HINTS.some((kw) => String(e.text).toLowerCase().includes(kw)) && !e.private);
      supporting = [];
      confidenceOverride = 'Strong';
      answer = [
        `${privateEntries.length} of ${entries.length} entries are marked Private and will be stripped from the Shareable Story with a redaction audit count.`,
        privateEntries.length ? `Private entry IDs (kept for your personal reflection only): ${privateEntries.map((e) => e.id).join(', ')}.` : 'No entries are currently private.',
        hints.length ? `${hints.length} public ${hints.length === 1 ? 'entry mentions' : 'entries mention'} sensitive-sounding topics (${hints.slice(0, 4).map((e) => e.id).join(', ')}); consider marking them private.` : '',
        'API keys are never analyzed, stored, or exported — the Gemini key stays in page memory only.',
      ].filter(Boolean).join(' ');
      break;
    }

    case 'plan': {
      const plan = ctx.plan;
      if (!plan || typeof plan !== 'object') {
        emptyAnswer('No next-year plan has been generated yet. Go to the Insights tab, accept or reshape insights, then open Next-Year Plan to generate it.');
        break;
      }
      const buckets = plan.buckets || {};
      const b = (k) => (Array.isArray(buckets[k]) ? buckets[k] : []);
      supporting = [];
      strength = 0.8;
      answer = [
        `Plan: ${plan.title || 'Next-Year Plan'} (effort limit ${plan.effortLimitHoursPerWeek || 10}h/week).`,
        `Keep: ${b('keep').map((a) => a.title).join('; ') || 'none yet'}.`,
        `Stop: ${b('stop').map((a) => a.title).join('; ') || 'none yet'}.`,
        `Start: ${b('start').map((a) => a.title).join('; ') || 'none yet'}.`,
        `Experiments: ${b('experiments').map((a) => a.title).join('; ') || 'none yet'}.`,
        `Q1 milestone: ${(plan.quarters?.Q1 || []).map((m) => m.title).slice(0, 2).join('; ') || 'see plan'}.`,
      ].join(' ');
      break;
    }

    case 'summary': {
      const roll = { positive: 0, negative: 0, neutral: 0 };
      for (const e of entries) {
        const p = e.sentiment?.polarity;
        if (p === 'positive') roll.positive += 1;
        else if (p === 'negative') roll.negative += 1;
        else roll.neutral += 1;
      }
      const synth = buildSynthesis(resolved);
      const conf = summarizeConfidence(insights);
      supporting = entries.slice(0, 4);
      strength = entries.length >= 4 ? 0.7 : 0.3;
      answer = [
        `You have ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} covering ${(reflection.monthStats || []).length} month(s).`,
        `Tone: ${roll.positive} positive, ${roll.negative} negative, ${roll.neutral} neutral.`,
        `Insights: ${conf.Strong} Strong, ${conf.Moderate} Moderate, ${conf['Thin Evidence']} Thin Evidence.`,
        synth.topInsights.length ? `Top findings: ${synth.topInsights.map((r) => `${r.title} [${r.evidenceIds.join(', ')}] (${r.confidence})`).join(' | ')}.` : '',
        synth.disputed.length ? `${synth.disputed.length} insight(s) marked Disagree are excluded from the plan.` : '',
        entries.length < 4 ? 'Evidence is sparse overall — treat this summary as provisional.' : '',
      ].filter(Boolean).join(' ');
      break;
    }

    case 'fallback':
    default: {
      const tokens = tokenize(cleanQuestion);
      if (tokens.length === 0) {
        emptyAnswer(`I could not find a specific question in "${cleanQuestion}". Try one of the suggested questions.`);
        break;
      }
      const scored = entries.map((e) => {
        const hay = `${e.text} ${e.category} ${(e.tags || []).join(' ')} ${e.monthLabel || ''}`.toLowerCase();
        const score = tokens.reduce((s, t) => s + (hay.includes(t) ? 1 : 0), 0);
        return { e, score };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
      if (scored.length === 0) {
        emptyAnswer(`No entries mention ${tokens.map((t) => `"${t}"`).join(', ')}. I only answer from your logged evidence, so I will not guess. Try asking about drain months, effort vs. return, patterns, blind spots, or your plan.`);
        break;
      }
      supporting = scored.slice(0, 6).map((x) => x.e);
      strength = Math.min(1, 0.35 + supporting.length * 0.1);
      answer = `Found ${scored.length} matching ${scored.length === 1 ? 'entry' : 'entries'} for ${tokens.map((t) => `"${t}"`).join(', ')}: ${supporting.map((e) => `${e.id}${e.date ? ` (${e.date})` : ''}: "${sanitizeString(e.text, 110)}"`).join('; ')}.`;
      break;
    }
  }

  return finish();
}

/**
 * Follow-up question prompts per intent.
 * @param {string} intent Intent ID.
 * @returns {string[]} Follow-ups.
 */
function buildFollowUps(intent) {
  const map = {
    'drain-months': ['What did I do differently in my peak months?', 'What should I stop next year?'],
    'peak-months': ['Which months drained me most, and why?', 'What patterns kept repeating?'],
    'effort-return': ['What should I stop next year?', 'What should I start next year?'],
    'turning-points': ['What patterns kept repeating?', 'What went well that I should keep?'],
    patterns: ['Which months drained me most, and why?', 'What might I be blind to?'],
    'blind-spots': ['Where is my evidence thin?', 'What should I start next year?'],
    abandoned: ['What patterns kept repeating?', 'What should I stop next year?'],
    money: ['Where did I spend the most energy for the least return?', 'What is my next-year plan?'],
    plan: ['Which months drained me most, and why?', 'What might I be blind to?'],
    summary: ['Which months drained me most, and why?', 'What should I keep next year?'],
  };
  return map[intent] || ['Which months drained me most, and why?', 'What patterns kept repeating?'];
}

/**
 * Format a money value plainly.
 * @param {number} value Amount.
 * @returns {string} Formatted string.
 */
function formatMoney(value) {
  const n = Number(value) || 0;
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

/**
 * Escape an answer into safe HTML paragraphs for display (defense in depth).
 * @param {string} answer Plain-text answer.
 * @returns {string} Escaped HTML.
 */
export function renderAnswerHTML(answer) {
  return escapeHTML(answer).replace(/\n{2,}/g, '</p><p>');
}
