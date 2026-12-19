/**
 * @file Realistic next-year action planner for YearLens Studio.
 * Converts accepted (and challenged/reshaped) insights into a paced
 * Keep / Stop / Start / Experiments plan with quarterly milestones and
 * a strict weekly effort budget.
 */

import { CATEGORIES, PLANNER_LIMITS } from './constants.js';
import { sanitizeString, sanitizeNumber, generateSecureId } from './security.js';
import { resolveInsights, buildSynthesis } from './qa-engine.js';

/**
 * @typedef {'keep'|'stop'|'start'|'experiments'} PlanBucket
 */

/**
 * @typedef {object} PlanAction
 * @property {string} id Action ID (`act-001`…).
 * @property {PlanBucket} bucket Bucket.
 * @property {string} title Action title.
 * @property {string} rationale Why this action exists, grounded in evidence.
 * @property {string} cadence Suggested cadence.
 * @property {number} effortHoursPerWeek Effort allocation in hours/week.
 * @property {'Q1'|'Q2'|'Q3'|'Q4'} quarterFocus Primary quarter.
 * @property {string[]} evidenceIds Supporting evidence IDs.
 * @property {string} sourceInsightId Source insight ID or '' for fallback actions.
 * @property {'Strong'|'Moderate'|'Thin Evidence'} confidence Confidence carried from the insight.
 * @property {string} status Action status (`active`).
 */

/**
 * @typedef {object} PlanMilestone
 * @property {string} id Milestone ID (`ms-001`…).
 * @property {'Q1'|'Q2'|'Q3'|'Q4'} quarter Quarter.
 * @property {string} title Milestone title.
 * @property {string} detail Milestone detail.
 * @property {string[]} actionIds Related action IDs.
 * @property {string[]} evidenceIds Related evidence IDs.
 */

/**
 * @typedef {object} PlanExcluded
 * @property {string} insightId Insight ID.
 * @property {string} title Insight title.
 * @property {string} reason Exclusion reason.
 */

/**
 * @typedef {object} YearPlan
 * @property {string} id Plan ID.
 * @property {string} title Plan title.
 * @property {number} nextYear Next year.
 * @property {number} generatedAt Epoch ms.
 * @property {string} summary Plan summary.
 * @property {number} effortLimitHoursPerWeek Weekly effort limit.
 * @property {number} totalPlannedHoursPerWeek Allocated weekly hours.
 * @property {Record<PlanBucket, PlanAction[]>} buckets Actions by bucket.
 * @property {Record<'Q1'|'Q2'|'Q3'|'Q4', PlanMilestone[]>} quarters Milestones by quarter.
 * @property {string[]} guardrails Effort/energy guardrails.
 * @property {Array<{ insightId: string, title: string, confidence: string, weight: number, status: string, evidenceIds: string[] }>} evidenceBasis Insights used.
 * @property {PlanExcluded[]} excluded Disagreed insights excluded from the plan.
 * @property {string} synthesis Human-readable synthesis after challenges.
 * @property {object} meta Plan metadata.
 */

/**
 * Bucket display metadata.
 * @type {Readonly<Record<PlanBucket, { label: string, description: string }>>}
 */
export const BUCKET_META = Object.freeze({
  keep: { label: 'Keep', description: 'What already works and deserves protection.' },
  stop: { label: 'Stop', description: 'What drains energy or returns little; cap or retire it.' },
  start: { label: 'Start', description: 'Small new habits that close blind spots.' },
  experiments: { label: 'Experiments', description: 'Low-commitment tests before real investment.' },
});

/**
 * Extract supporting entries from evidence IDs.
 * @param {Array<Record<string, any>>} entries Entries.
 * @param {string[]} ids Evidence IDs.
 * @param {number} [limit=4] Limit.
 * @returns {string[]} Evidence IDs that exist.
 */
function existingEvidenceIds(entries, ids, limit = 4) {
  const set = new Set(entries.map((e) => e.id));
  return (Array.isArray(ids) ? ids : []).filter((id) => set.has(id)).slice(0, limit);
}

/**
 * Pick fallback evidence IDs from entries matching a predicate.
 * @param {Array<Record<string, any>>} entries Entries.
 * @param {(e: Record<string, any>) => boolean} predicate Filter.
 * @param {number} [limit=3] Limit.
 * @returns {string[]} IDs.
 */
function fallbackEvidence(entries, predicate, limit = 3) {
  return entries.filter(predicate).slice(0, limit).map((e) => e.id);
}

/**
 * Create a raw action candidate from an insight.
 * @param {object} insight Resolved insight.
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {Array<{ bucket: PlanBucket, title: string, rationale: string, cadence: string, baseEffort: number, quarterFocus: 'Q1'|'Q2'|'Q3'|'Q4', evidenceIds: string[], sourceInsightId: string, confidence: string, priority: number }>} Candidates.
 */
function candidatesFromInsight(insight, entries) {
  const ev = existingEvidenceIds(entries, insight.evidenceIds, 4);
  const weight = insight.effectiveWeight || 1;
  const priority = Math.max(0.01, weight * Math.max(0.1, insight.confidenceScore || 0.3));
  const context = insight.userContext ? ` User context: ${insight.userContext}` : '';
  const base = {
    evidenceIds: ev,
    sourceInsightId: insight.id,
    confidence: insight.confidence,
    priority,
  };
  const label = insight.category
    ? (CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (insight.category)]?.label || insight.category)
    : '';
  const summary = sanitizeString(insight.displaySummary, 260);

  switch (insight.type) {
    case 'peak-month':
      return [{
        ...base,
        bucket: 'keep',
        title: `Protect the routines behind ${insight.title.replace(/^Peak month:\s*/i, '')}`,
        rationale: `${summary}${context}`,
        cadence: 'Weekly, non-negotiable',
        baseEffort: 2,
        quarterFocus: 'Q1',
      }];
    case 'drain-month':
      return [{
        ...base,
        bucket: 'stop',
        title: `Cap commitments during the ${insight.title.replace(/^Most draining month:\s*/i, '')} pattern`,
        rationale: `${summary} Identify the recurring obligation in that period and pre-commit a boundary before it hits.${context}`,
        cadence: 'Pre-emptive, one month ahead',
        baseEffort: 1,
        quarterFocus: 'Q1',
      }];
    case 'effort-mismatch':
      return [{
        ...base,
        bucket: 'stop',
        title: `Reduce over-indexed effort in ${label || 'your heaviest area'}`,
        rationale: `${summary} Set a weekly time cap and redirect the reclaimed hours to a higher-satisfaction area.${context}`,
        cadence: 'Weekly time cap',
        baseEffort: 2,
        quarterFocus: 'Q1',
      }, {
        ...base,
        bucket: 'experiments',
        title: `Test a lower-effort version of ${label || 'that area'}`,
        rationale: `Run a 30-day experiment with a hard cap to see whether results hold with less effort.${context}`,
        cadence: '30-day trial',
        baseEffort: 1.5,
        quarterFocus: 'Q2',
      }];
    case 'abandoned-goal':
      return [{
        ...base,
        bucket: 'stop',
        title: `Decide: shrink or intentionally retire ${label || 'the dropped goal'}`,
        rationale: `${summary} Either retire it cleanly or restart with a quarter of the scope.${context}`,
        cadence: 'One decisive review',
        baseEffort: 1,
        quarterFocus: 'Q1',
      }, {
        ...base,
        bucket: 'experiments',
        title: `2-week minimum-viable restart test for ${label || 'the dropped goal'}`,
        rationale: `Test a tiny version before recommitting: 15 minutes, twice a week, for two weeks.${context}`,
        cadence: '2 weeks, then decide',
        baseEffort: 1,
        quarterFocus: 'Q2',
      }];
    case 'blind-spot':
      return [{
        ...base,
        bucket: 'start',
        title: `Start a small weekly check-in for ${label || 'the under-logged area'}`,
        rationale: `${summary} Keep it deliberately small so it survives busy weeks.${context}`,
        cadence: 'Weekly, 20 minutes',
        baseEffort: 1,
        quarterFocus: 'Q1',
      }];
    case 'turning-point':
      return [{
        ...base,
        bucket: 'keep',
        title: 'Anchor the lesson from your turning point',
        rationale: `${summary} Write down the decision rule that made the shift possible and reuse it when a similar fork appears.${context}`,
        cadence: 'Quarterly reflection',
        baseEffort: 0.5,
        quarterFocus: 'Q1',
      }];
    case 'thin-evidence':
      return [{
        ...base,
        bucket: 'start',
        title: 'Log two entries per week to close evidence gaps',
        rationale: `${summary} Better evidence next quarter means better pattern detection and fewer Thin Evidence admissions.${context}`,
        cadence: 'Twice weekly, 2 minutes',
        baseEffort: 0.5,
        quarterFocus: 'Q1',
      }];
    case 'recurring-pattern':
    default: {
      if (/^Repeating drain signal/i.test(insight.title)) {
        const word = (insight.title.match(/"([^"]+)"/) || [])[1] || 'the recurring stressor';
        return [{
          ...base,
          bucket: 'stop',
          title: `Build a guardrail against "${word}"`,
          rationale: `${summary}${context}`,
          cadence: 'Weekly review of triggers',
          baseEffort: 1,
          quarterFocus: 'Q1',
        }, {
          ...base,
          bucket: 'experiments',
          title: `30-day experiment to pre-empt "${word}"`,
          rationale: `Test one concrete prevention step and log whether the stressor recurs.${context}`,
          cadence: '30-day trial',
          baseEffort: 1,
          quarterFocus: 'Q2',
        }];
      }
      return [{
        ...base,
        bucket: 'keep',
        title: `Keep investing in ${label || 'your recurring positive theme'}`,
        rationale: `${summary}${context}`,
        cadence: 'Weekly minimum block',
        baseEffort: 1.5,
        quarterFocus: 'Q1',
      }];
    }
  }
}

/**
 * Build fallback candidates when insights are missing or all disagreed.
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {Array<{ bucket: PlanBucket, title: string, rationale: string, cadence: string, baseEffort: number, quarterFocus: 'Q1'|'Q2'|'Q3'|'Q4', evidenceIds: string[], sourceInsightId: string, confidence: string, priority: number }>} Candidates.
 */
function fallbackCandidates(entries) {
  const positive = fallbackEvidence(entries, (e) => (e.sentiment?.score || 0) > 0.2, 3);
  const negative = fallbackEvidence(entries, (e) => (e.sentiment?.score || 0) < -0.2, 3);
  /** @type {Array<{ bucket: PlanBucket, title: string, rationale: string, cadence: string, baseEffort: number, quarterFocus: 'Q1'|'Q2'|'Q3'|'Q4', evidenceIds: string[], sourceInsightId: string, confidence: 'Strong'|'Moderate'|'Thin Evidence', priority: number }>} */
  const out = [];
  out.push({
    bucket: 'keep',
    title: 'Keep the routines that gave you energy',
    rationale: positive.length
      ? `Protect the habits behind your most positive entries (${positive.join(', ')}).`
      : 'No accepted insight identifies a clear anchor yet; start by protecting the one routine that reliably restores you.',
    cadence: 'Weekly minimum block',
    baseEffort: 1.5,
    quarterFocus: 'Q1',
    evidenceIds: positive,
    sourceInsightId: '',
    confidence: positive.length >= 2 ? 'Moderate' : 'Thin Evidence',
    priority: 0.2,
  });
  out.push({
    bucket: 'stop',
    title: 'Audit one recurring commitment with low return',
    rationale: negative.length
      ? `Review the obligations behind your draining entries (${negative.join(', ')}) and cap or drop one.`
      : 'No clear drain was flagged; do one honest audit of your calendar for commitments that return little.',
    cadence: 'One 30-minute audit',
    baseEffort: 1,
    quarterFocus: 'Q1',
    evidenceIds: negative,
    sourceInsightId: '',
    confidence: negative.length >= 2 ? 'Moderate' : 'Thin Evidence',
    priority: 0.18,
  });
  out.push({
    bucket: 'start',
    title: 'Start a 10-minute weekly reflection',
    rationale: 'Log two short entries per week so next quarter has enough evidence for stronger conclusions.',
    cadence: 'Weekly, 10 minutes',
    baseEffort: 0.5,
    quarterFocus: 'Q1',
    evidenceIds: [],
    sourceInsightId: '',
    confidence: 'Thin Evidence',
    priority: 0.15,
  });
  out.push({
    bucket: 'experiments',
    title: 'Run one 30-day small experiment in an under-logged area',
    rationale: 'Pick an area with thin evidence and test a tiny commitment before planning bigger changes.',
    cadence: '30-day trial',
    baseEffort: 1,
    quarterFocus: 'Q2',
    evidenceIds: [],
    sourceInsightId: '',
    confidence: 'Thin Evidence',
    priority: 0.14,
  });
  return out;
}

/**
 * Allocate weekly effort across actions while respecting the limit.
 * @param {Array<{ bucket: PlanBucket, title: string, rationale: string, cadence: string, baseEffort: number, quarterFocus: 'Q1'|'Q2'|'Q3'|'Q4', evidenceIds: string[], sourceInsightId: string, confidence: string, priority: number, weightFactor: number }>} chosen Chosen candidates.
 * @param {number} limit Weekly hour limit.
 * @returns {Array<{ candidate: typeof chosen[number], effort: number }>} Allocations sorted by priority.
 */
function allocateEffort(chosen, limit) {
  const minEffort = 0.25;
  let list = [...chosen].sort((a, b) => b.priority - a.priority);
  // Trim lowest-priority items if even the minimum cannot fit.
  while (list.length > 0 && list.length * minEffort > limit) list = list.slice(0, -1);

  const raw = list.map((c) => ({
    candidate: c,
    effort: Math.max(minEffort, roundQuarter(c.baseEffort * c.weightFactor)),
  }));
  const summarize = (arr) => arr.reduce((s, a) => s + a.effort, 0);
  let total = summarize(raw);

  if (total > limit) {
    const factor = limit / total;
    for (const item of raw) {
      item.effort = Math.max(minEffort, Math.floor((item.effort * factor) * 4) / 4);
    }
    // Fix rounding overshoot by reducing the largest allocations first.
    let guard = 0;
    while (summarize(raw) > limit && guard < 200) {
      const largest = [...raw].sort((a, b) => b.effort - a.effort)[0];
      if (!largest || largest.effort <= minEffort) break;
      largest.effort = Math.max(minEffort, roundQuarter(largest.effort - 0.25));
      guard += 1;
    }
    // If still over limit, drop the lowest-priority action.
    while (summarize(raw) > limit && raw.length > 0) raw.pop();
  }
  return raw.map((a) => ({ candidate: a.candidate, effort: Math.round(a.effort * 100) / 100 }));
}

/**
 * Round to nearest quarter hour.
 * @param {number} n Number.
 * @returns {number} Rounded.
 */
function roundQuarter(n) {
  return Math.round(n * 4) / 4;
}

/**
 * Build quarterly milestones from finalized actions.
 * @param {PlanAction[]} actions Actions.
 * @returns {Record<'Q1'|'Q2'|'Q3'|'Q4', PlanMilestone[]>} Milestones per quarter.
 */
function buildMilestones(actions) {
  /** @type {Record<'Q1'|'Q2'|'Q3'|'Q4', PlanMilestone[]>} */
  const quarters = { Q1: [], Q2: [], Q3: [], Q4: [] };
  let counter = 0;
  const nextId = () => `ms-${String(++counter).padStart(3, '0')}`;

  const focusByQuarter = {
    Q1: (a) => a.quarterFocus === 'Q1',
    Q2: (a) => a.quarterFocus === 'Q2',
    Q3: (a) => a.quarterFocus === 'Q2' || a.quarterFocus === 'Q3',
    Q4: () => true,
  };

  const titles = {
    Q1: 'Set the foundation',
    Q2: 'Run the tests',
    Q3: 'Adjust what is not working',
    Q4: 'Review the year and recommit',
  };

  for (const quarter of /** @type {Array<'Q1'|'Q2'|'Q3'|'Q4'>} */ (['Q1', 'Q2', 'Q3', 'Q4'])) {
    const picked = actions.filter(focusByQuarter[quarter]);
    const relevant = picked.length ? picked : actions.slice(0, 4);
    const actionIds = relevant.map((a) => a.id);
    const evidenceIds = Array.from(new Set(relevant.flatMap((a) => a.evidenceIds))).slice(0, 6);
    const detailParts = relevant.map((a) => `${a.title} (${a.cadence}, ${a.effortHoursPerWeek}h/wk)`);
    const detail = quarter === 'Q4'
      ? `Compare the year against your baseline evidence (${evidenceIds.join(', ') || 'entries'}), celebrate what held, and carry only what earned its place.`
      : detailParts.join('; ');
    quarters[quarter].push({
      id: nextId(),
      quarter,
      title: `${quarter} — ${titles[quarter]}`,
      detail,
      actionIds,
      evidenceIds,
    });
    if (quarter === 'Q3') {
      quarters[quarter].push({
        id: nextId(),
        quarter,
        title: 'Q3 checkpoint — thin-evidence review',
        detail: 'Re-run reflection. Anything still marked Thin Evidence gets more observation time before extra effort.',
        actionIds: [],
        evidenceIds: [],
      });
    }
  }
  return quarters;
}

/**
 * Generate a realistic next-year plan from accepted/reshaped insights.
 * @param {object} [params] Inputs.
 * @param {Array<Record<string, any>>} [params.entries] Evidence entries.
 * @param {Array<Record<string, any>>} [params.insights] Reflection insights.
 * @param {Record<string, any>} [params.challenges] Challenge state.
 * @param {number} [params.effortLimitHoursPerWeek] Weekly effort limit.
 * @param {number} [params.nextYear] Next calendar year.
 * @param {string} [params.title] Optional custom title.
 * @returns {YearPlan} Generated plan.
 */
export function generatePlan(params = {}) {
  const entries = Array.isArray(params.entries) ? params.entries : [];
  const insights = Array.isArray(params.insights) ? params.insights : [];
  const challenges = params.challenges || {};
  const nextYear = Number.isInteger(params.nextYear) ? params.nextYear : new Date().getFullYear() + 1;
  const effortLimit = sanitizeNumber(params.effortLimitHoursPerWeek, {
    min: 1,
    max: 60,
    fallback: PLANNER_LIMITS.DEFAULT_EFFORT_LIMIT_HOURS_PER_WEEK,
    decimals: 2,
  });

  const resolved = resolveInsights(insights, challenges);
  const accepted = resolved.filter((r) => r.accepted);
  const synthesis = buildSynthesis(resolved);

  // Build candidates from accepted insights; fall back if none yield actions.
  /** @type {ReturnType<typeof candidatesFromInsight>} */
  let candidates = [];
  for (const insight of accepted) {
    const weightFactor = Math.max(0.5, Math.min(2, insight.effectiveWeight || 1));
    for (const c of candidatesFromInsight(insight, entries)) {
      candidates.push({ ...c, weightFactor });
    }
  }
  if (candidates.length === 0) {
    candidates = fallbackCandidates(entries).map((c) => ({ ...c, weightFactor: 1 }));
  }

  // Choose best candidate per bucket first, then fill by priority up to the initiative cap.
  const bucketOrder = PLANNER_LIMITS.BUCKETS;
  const maxInitiatives = PLANNER_LIMITS.MAX_ACTIVE_INITIATIVES;
  /** @type {typeof candidates} */
  let chosen = [];
  for (const bucket of bucketOrder) {
    const best = candidates.filter((c) => c.bucket === bucket).sort((a, b) => b.priority - a.priority)[0];
    if (best && chosen.length < maxInitiatives) chosen.push(best);
  }
  const remaining = candidates
    .filter((c) => !chosen.includes(c))
    .sort((a, b) => b.priority - a.priority);
  for (const c of remaining) {
    if (chosen.length >= maxInitiatives) break;
    chosen.push(c);
  }
  // Ensure every bucket has at least one item using defaults when insights omitted a bucket.
  // Never grow past the initiative cap: replace a duplicate-bucket item instead.
  const fallback = fallbackCandidates(entries);
  for (const bucket of bucketOrder) {
    if (chosen.some((c) => c.bucket === bucket)) continue;
    const def = fallback.find((f) => f.bucket === bucket);
    if (!def) continue;
    if (chosen.length >= maxInitiatives) {
      const counts = new Map(bucketOrder.map((b) => [b, chosen.filter((c) => c.bucket === b).length]));
      let dropIndex = -1;
      for (let i = 0; i < chosen.length; i += 1) {
        if ((counts.get(chosen[i].bucket) || 0) <= 1) continue;
        if (dropIndex === -1 || chosen[i].priority < chosen[dropIndex].priority) dropIndex = i;
      }
      if (dropIndex === -1) continue;
      chosen.splice(dropIndex, 1);
    }
    chosen.push({ ...def, weightFactor: 1 });
  }

  const allocations = allocateEffort(chosen, effortLimit);

  /** @type {Record<PlanBucket, PlanAction[]>} */
  const buckets = { keep: [], stop: [], start: [], experiments: [] };
  /** @type {Array<{ bucket: PlanBucket, action: PlanAction, priority: number }>} */
  const created = [];
  let actionCounter = 0;

  // Stable bucket order for IDs: keep, stop, start, experiments.
  for (const bucket of bucketOrder) {
    const items = allocations
      .filter((a) => a.candidate.bucket === bucket)
      .sort((a, b) => b.candidate.priority - a.candidate.priority);
    for (const item of items) {
      /** @type {PlanAction} */
      const action = {
        id: `act-${String(++actionCounter).padStart(3, '0')}`,
        bucket,
        title: sanitizeString(item.candidate.title, 160),
        rationale: sanitizeString(item.candidate.rationale, 600),
        cadence: sanitizeString(item.candidate.cadence, 80),
        effortHoursPerWeek: item.effort,
        quarterFocus: item.candidate.quarterFocus,
        evidenceIds: item.candidate.evidenceIds,
        sourceInsightId: item.candidate.sourceInsightId || '',
        confidence: /** @type {PlanAction['confidence']} */ (item.candidate.confidence || 'Thin Evidence'),
        status: 'active',
      };
      buckets[bucket].push(action);
      created.push({ bucket, action, priority: item.candidate.priority });
    }
  }

  const allActions = bucketOrder.flatMap((b) => buckets[b]);
  const totalPlanned = Math.round(allActions.reduce((s, a) => s + a.effortHoursPerWeek, 0) * 100) / 100;
  const quarters = buildMilestones(allActions);

  const excluded = resolved.filter((r) => !r.accepted).map((r) => ({
    insightId: r.id,
    title: r.title,
    reason: r.status === 'disagreed'
      ? 'Marked Disagree by user — excluded from the plan.'
      : `Excluded (status: ${r.status}, weight: ${r.effectiveWeight}).`,
  }));

  const guardrails = [
    `Weekly effort limit: ${effortLimit}h. Planned allocation is ${totalPlanned}h/week — never trade sleep or health to exceed the cap.`,
    'Treat Thin Evidence items as hypotheses: observe for 30 days before increasing effort.',
    'If an experiment misses two consecutive check-ins, shrink it rather than abandoning the whole plan.',
    'Re-run reflection and review this plan at the end of each quarter.',
  ];

  const keepCount = buckets.keep.length;
  const stopCount = buckets.stop.length;
  const startCount = buckets.start.length;
  const expCount = buckets.experiments.length;
  const title = sanitizeString(params.title, 120) || `${nextYear} Plan — Paced & Evidence-Backed`;
  const summary = [
    `A realistic ${nextYear} plan with ${keepCount} keep, ${stopCount} stop, ${startCount} start, and ${expCount} experiment action${expCount === 1 ? '' : 's'}.`,
    `Total planned effort: ${totalPlanned}h/week within a ${effortLimit}h/week limit.`,
    accepted.length > 0
      ? `Built from ${accepted.length} accepted insight${accepted.length === 1 ? '' : 's'}; ${excluded.length} disagreed insight${excluded.length === 1 ? '' : 's'} excluded.`
      : `No accepted insights were available, so this plan uses cautious defaults from ${entries.length} entries.`,
  ].join(' ');

  return {
    id: generateSecureId('plan'),
    title,
    nextYear,
    generatedAt: Date.now(),
    summary,
    effortLimitHoursPerWeek: effortLimit,
    totalPlannedHoursPerWeek: totalPlanned,
    buckets,
    quarters,
    guardrails,
    evidenceBasis: accepted.map((r) => ({
      insightId: r.id,
      title: r.title,
      confidence: r.confidence,
      weight: r.effectiveWeight,
      status: r.status,
      evidenceIds: [...r.evidenceIds],
    })),
    excluded,
    synthesis: synthesis.summaryText,
    meta: {
      acceptedInsightIds: accepted.map((r) => r.id),
      challengedInsightIds: resolved.filter((r) => r.status !== 'accepted').map((r) => r.id),
      sourceEntryCount: entries.length,
      bucketCounts: { keep: keepCount, stop: stopCount, start: startCount, experiments: expCount },
    },
  };
}

/**
 * Summarize a plan as a plain-text paragraph.
 * @param {YearPlan} plan Plan.
 * @returns {string} Summary.
 */
export function summarizePlan(plan) {
  if (!plan || typeof plan !== 'object') return 'No plan generated.';
  return sanitizeString(plan.summary, 600);
}

/**
 * Render a plan to Markdown (plain, sanitized text; never raw HTML).
 * @param {YearPlan} plan Plan.
 * @returns {string} Markdown.
 */
export function planToMarkdown(plan) {
  if (!plan || typeof plan !== 'object') return '';
  const lines = [];
  lines.push(`# ${sanitizeString(plan.title, 120)}`);
  lines.push('');
  lines.push(sanitizeString(plan.summary, 600));
  lines.push('');
  lines.push(`**Effort budget:** ${plan.totalPlannedHoursPerWeek}h/week planned of ${plan.effortLimitHoursPerWeek}h/week limit.`);
  lines.push('');
  for (const bucket of PLANNER_LIMITS.BUCKETS) {
    lines.push(`## ${BUCKET_META[bucket].label}`);
    lines.push(`_${BUCKET_META[bucket].description}_`);
    lines.push('');
    const items = Array.isArray(plan.buckets?.[bucket]) ? plan.buckets[bucket] : [];
    if (items.length === 0) {
      lines.push('- _Nothing planned in this bucket._');
    } else {
      for (const a of items) {
        const cite = a.evidenceIds?.length ? ` — evidence: ${a.evidenceIds.join(', ')}` : '';
        lines.push(`- **${sanitizeString(a.title, 160)}** (${a.effortHoursPerWeek}h/wk, ${a.cadence}; ${a.confidence})${cite}`);
        lines.push(`  - ${sanitizeString(a.rationale, 400)}`);
      }
    }
    lines.push('');
  }
  lines.push('## Quarterly Milestones');
  lines.push('');
  for (const q of /** @type {Array<'Q1'|'Q2'|'Q3'|'Q4'>} */ (['Q1', 'Q2', 'Q3', 'Q4'])) {
    const ms = Array.isArray(plan.quarters?.[q]) ? plan.quarters[q] : [];
    lines.push(`### ${q}`);
    for (const m of ms) {
      lines.push(`- **${sanitizeString(m.title, 140)}** — ${sanitizeString(m.detail, 500)}`);
    }
    lines.push('');
  }
  lines.push('## Guardrails');
  for (const g of plan.guardrails || []) lines.push(`- ${sanitizeString(g, 240)}`);
  if ((plan.excluded || []).length) {
    lines.push('');
    lines.push('## Excluded Insights');
    for (const ex of plan.excluded) {
      lines.push(`- ${ex.insightId}: ${sanitizeString(ex.title, 140)} — ${sanitizeString(ex.reason, 200)}`);
    }
  }
  return lines.join('\n');
}
