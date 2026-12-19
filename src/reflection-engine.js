/**
 * @file Honest reflection engine for YearLens Studio.
 * Produces evidence-linked insights: peak/drain months, turning points,
 * recurring patterns, abandoned goals, effort/satisfaction mismatches,
 * blind spots, and explicit thin-evidence admissions.
 */

import {
  CATEGORIES,
  MONTHS,
  POSITIVE_WORDS,
  NEGATIVE_WORDS,
  TURNING_POINT_WORDS,
  GOAL_START_WORDS,
  GOAL_ABANDON_WORDS,
  CONFIDENCE,
  PRIVACY,
} from './constants.js';
import { sanitizeString } from './security.js';

/**
 * @typedef {'Strong'|'Moderate'|'Thin Evidence'} ConfidenceLabel
 */

/**
 * @typedef {object} EvidenceRef
 * @property {string} id Evidence ID.
 * @property {string|null} date ISO date or null.
 * @property {string} monthLabel Month label.
 * @property {string} snippet Short text excerpt.
 */

/**
 * @typedef {object} Insight
 * @property {string} id Insight ID (`ins-001`…).
 * @property {string} type Insight type.
 * @property {string} title Short headline.
 * @property {string} summary Evidence-linked explanation.
 * @property {string[]} evidenceIds Cited evidence IDs.
 * @property {string[]} dates Cited dates.
 * @property {EvidenceRef[]} evidence Detailed evidence references.
 * @property {ConfidenceLabel} confidence Confidence label.
 * @property {number} confidenceScore Confidence in [0, 1].
 * @property {number} sampleSize Number of supporting entries.
 * @property {string} [category] Related category key where applicable.
 * @property {boolean} challengeable Whether users can challenge/reshape this insight.
 */

/**
 * @typedef {object} ReflectionReport
 * @property {Insight[]} insights Ranked insights.
 * @property {Array<{ month: number, label: string, count: number, avgSentiment: number, hours: number }>} monthStats Monthly aggregates.
 * @property {Array<{ month: number, label: string, count: number, avgSentiment: number, hours: number }>} peakMonths Top positive months.
 * @property {Array<{ month: number, label: string, count: number, avgSentiment: number, hours: number }>} drainMonths Top negative months.
 * @property {Array<{ id: string, date: string|null, monthLabel: string, text: string, reasons: string[] }>} turningPoints Detected turning points.
 * @property {Array<{ category: string, label: string, count: number, hours: number, avgSentiment: number, share: number }>} categoryStats Category aggregates.
 * @property {string[]} blindSpots Blind-spot headlines.
 * @property {number} coverageRatio Thin-evidence month coverage.
 * @property {number} totalEntries Entries analyzed.
 * @property {number} generatedAt Epoch ms.
 */

/**
 * Lowercase text helper.
 * @param {unknown} value Value.
 * @returns {string} Lowercased string.
 */
function lower(value) {
  return String(value ?? '').toLowerCase();
}

/**
 * Count distinct lexicon hits in text.
 * @param {string} text Text.
 * @param {readonly string[]} words Lexicon.
 * @returns {string[]} Matched words.
 */
function hits(text, words) {
  const hay = lower(text);
  return words.filter((w) => hay.includes(lower(w)));
}

/**
 * Compute a confidence label from sample size and signal strength.
 * @param {number} sampleSize Supporting entry count.
 * @param {number} strength Signal strength in [0, 1].
 * @returns {{ label: ConfidenceLabel, score: number }} Confidence.
 */
export function computeConfidence(sampleSize, strength = 0.8) {
  const count = Math.max(0, Number(sampleSize) || 0);
  const s = Math.max(0, Math.min(1, Number(strength) || 0));
  const score = Math.max(0, Math.min(1, (count / 4) * 0.7 + s * 0.3));
  const rounded = Math.round(score * 100) / 100;
  if (count >= CONFIDENCE.STRONG.minEntries && rounded >= CONFIDENCE.STRONG.minScore) {
    return { label: 'Strong', score: rounded };
  }
  if (count >= CONFIDENCE.MODERATE.minEntries && rounded >= CONFIDENCE.MODERATE.minScore) {
    return { label: 'Moderate', score: rounded };
  }
  return { label: 'Thin Evidence', score: rounded };
}

/**
 * Build compact evidence references from entries.
 * @param {Array<Record<string, any>>} entries Entries.
 * @param {number} [limit=5] Maximum references.
 * @returns {EvidenceRef[]} References.
 */
function toEvidenceRefs(entries, limit = 5) {
  return entries.slice(0, limit).map((e) => ({
    id: e.id,
    date: e.date || null,
    monthLabel: e.monthLabel || 'Undated',
    snippet: sanitizeString(e.text, 120),
  }));
}

/**
 * Build an insight object with standard shape.
 * @param {object} params Params.
 * @param {string} params.type Type.
 * @param {string} params.title Title.
 * @param {string} params.summary Summary.
 * @param {Array<Record<string, any>>} params.supporting Supporting entries.
 * @param {number} params.strength Signal strength 0–1.
 * @param {string} [params.category] Category.
 * @param {string} [params.reason] Extra metrics reason.
 * @returns {Omit<Insight, 'id'>} Insight draft.
 */
function makeInsight({ type, title, summary, supporting, strength, category, reason }) {
  const confidence = computeConfidence(supporting.length, strength);
  const refs = toEvidenceRefs(supporting);
  return {
    type,
    title,
    summary,
    evidenceIds: refs.map((r) => r.id),
    dates: refs.map((r) => r.date || r.monthLabel),
    evidence: refs,
    confidence: confidence.label,
    confidenceScore: confidence.score,
    sampleSize: supporting.length,
    ...(category ? { category } : {}),
    ...(reason ? { reason } : {}),
    challengeable: true,
  };
}

/**
 * Group entries by month with aggregates.
 * @param {Array<Record<string, any>>} entries Dated entries.
 * @returns {Array<{ month: number, label: string, count: number, avgSentiment: number, hours: number, entries: Array<Record<string, any>>, positives: string[], negatives: string[] }>} Month stats.
 */
function computeMonthStats(entries) {
  /** @type {Map<number, Array<Record<string, any>>>} */
  const map = new Map();
  for (const e of entries) {
    if (!e.month || e.month < 1 || e.month > 12) continue;
    if (!map.has(e.month)) map.set(e.month, []);
    map.get(e.month).push(e);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([month, items]) => {
      const count = items.length;
      const avgSentiment = items.reduce((s, e) => s + (e.sentiment?.score || 0), 0) / count;
      const hours = items.reduce((s, e) => s + (e.hours || 0), 0);
      const positives = Array.from(new Set(items.flatMap((e) => e.sentiment?.positiveHits || [])));
      const negatives = Array.from(new Set(items.flatMap((e) => e.sentiment?.negativeHits || [])));
      return {
        month,
        label: MONTHS[month - 1],
        count,
        avgSentiment: Math.round(avgSentiment * 100) / 100,
        hours: Math.round(hours * 100) / 100,
        entries: items,
        positives,
        negatives,
      };
    });
}

/**
 * Group entries by category with aggregates.
 * @param {Array<Record<string, any>>} entries All entries.
 * @returns {Array<{ category: string, label: string, count: number, hours: number, avgSentiment: number, share: number, entries: Array<Record<string, any>> }>} Category stats.
 */
function computeCategoryStats(entries) {
  /** @type {Map<string, Array<Record<string, any>>>} */
  const map = new Map();
  for (const e of entries) {
    const cat = e.category || 'other';
    if (!map.has(cat)) map.set(cat, []);
    map.get(cat).push(e);
  }
  const total = Math.max(1, entries.length);
  return Array.from(map.entries())
    .map(([category, items]) => {
      const count = items.length;
      const hours = items.reduce((s, e) => s + (e.hours || 0), 0);
      const avgSentiment = items.reduce((s, e) => s + (e.sentiment?.score || 0), 0) / count;
      const meta = CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (category)] || CATEGORIES.other;
      return {
        category,
        label: meta.label,
        count,
        hours: Math.round(hours * 100) / 100,
        avgSentiment: Math.round(avgSentiment * 100) / 100,
        share: Math.round((count / total) * 100) / 100,
        entries: items,
      };
    })
    .sort((a, b) => b.count - a.count || b.hours - a.hours);
}

/**
 * Identify turning-point entries by lexicon hits.
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {Array<{ id: string, date: string|null, monthLabel: string, text: string, reasons: string[] }>} Turning points.
 */
function findTurningPoints(entries) {
  const scored = entries.map((e) => {
    const reasons = hits(e.text, TURNING_POINT_WORDS);
    return { entry: e, reasons };
  }).filter((x) => x.reasons.length > 0);

  scored.sort((a, b) => b.reasons.length - a.reasons.length || String(a.entry.date || '').localeCompare(String(b.entry.date || '')));
  return scored.slice(0, 3).map(({ entry, reasons }) => ({
    id: entry.id,
    date: entry.date || null,
    monthLabel: entry.monthLabel || 'Undated',
    text: entry.text,
    reasons,
  }));
}

/**
 * Repeat count of drain words across entries.
 * @param {Array<Record<string, any>>} entries Entries.
 * @param {readonly string[]} lexicon Lexicon.
 * @returns {Array<{ word: string, count: number }>} Sorted repeats.
 */
function repeatedWords(entries, lexicon) {
  const counts = new Map();
  for (const e of entries) {
    for (const w of hits(e.text, lexicon)) {
      counts.set(w, (counts.get(w) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([word, count]) => ({ word, count }))
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count);
}

/**
 * Detect goal started then abandoned within the same category.
 * @param {Array<Record<string, any>>} entries Entries sorted by date.
 * @returns {Array<{ category: string, start: Record<string, any>, abandon: Record<string, any> }>} Pairs.
 */
function findAbandonedGoals(entries) {
  /** @type {Array<{ category: string, start: Record<string, any>, abandon: Record<string, any> }>} */
  const results = [];
  /** @type {Map<string, Record<string, any>>} */
  const started = new Map();
  for (const e of entries) {
    const cat = e.category || 'other';
    const text = lower(e.text);
    const isStart = GOAL_START_WORDS.some((w) => text.includes(w));
    const isAbandon = GOAL_ABANDON_WORDS.some((w) => text.includes(w)) || (Array.isArray(e.tags) && (e.tags.includes('abandoned') || e.tags.includes('lapse')));
    if (isStart && !isAbandon) {
      if (!started.has(cat)) started.set(cat, e);
    } else if (isAbandon && started.has(cat)) {
      results.push({ category: cat, start: started.get(cat), abandon: e });
      started.delete(cat);
    }
  }
  return results;
}

/**
 * Build a local thin-evidence signal from entries (months coverage).
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {{ coverageRatio: number, gaps: string[], missingMonths: number[] }} Coverage.
 */
function localCoverage(entries) {
  const counts = new Array(13).fill(0);
  for (const e of entries) {
    if (e.month >= 1 && e.month <= 12) counts[e.month] += 1;
  }
  const missingMonths = [];
  for (let m = 1; m <= 12; m += 1) {
    if (counts[m] === 0) missingMonths.push(m);
  }
  const covered = 12 - missingMonths.length;
  const gaps = [];
  if (entries.length < 4) gaps.push('Very few entries overall');
  if (missingMonths.length > 0) {
    gaps.push(`No entries for ${missingMonths.map((m) => MONTHS[m - 1]).join(', ')}`);
  }
  return { coverageRatio: Math.round((covered / 12) * 100) / 100, gaps, missingMonths };
}

/**
 * Analyze entries and generate evidence-linked reflection insights.
 * @param {Array<Record<string, any>>} entries Normalized evidence entries.
 * @param {object} [options] Options.
 * @param {boolean} [options.includePrivate=true] Include private entries (for personal reflection).
 * @returns {ReflectionReport} Reflection report.
 */
export function analyzeYear(entries, options = {}) {
  const { includePrivate = true } = options;
  const all = (Array.isArray(entries) ? entries : [])
    .filter((e) => includePrivate || !e.private);
  const sorted = [...all].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const monthStats = computeMonthStats(sorted);
  const categoryStats = computeCategoryStats(sorted);
  const turningPoints = findTurningPoints(sorted);
  const coverage = localCoverage(sorted);

  /** @type {Array<Omit<Insight, 'id'>>} */
  const drafts = [];
  /** @type {string[]} */
  const blindSpots = [];

  // ---- Peak month ----
  const peaks = [...monthStats]
    .filter((m) => m.count > 0)
    .sort((a, b) => b.avgSentiment - a.avgSentiment || b.count - a.count);
  const peakMonths = peaks.filter((m) => m.avgSentiment > 0).slice(0, 2).map(stripEntries);
  if (peaks.length > 0) {
    const peak = peaks[0];
    if (peak.avgSentiment > 0) {
      const reasons = peak.positives.slice(0, 4).join(', ') || 'positive entries';
      drafts.push(makeInsight({
        type: 'peak-month',
        title: `Peak month: ${peak.label}`,
        summary: `${peak.label} was your strongest month (${peak.avgSentiment > 0 ? '+' : ''}${peak.avgSentiment} avg sentiment across ${peak.count} ${peak.count === 1 ? 'entry' : 'entries'}). Positive signals: ${reasons}. Evidence: ${peak.entries.map((e) => e.id).join(', ')}.`,
        supporting: peak.entries,
        strength: Math.min(1, Math.abs(peak.avgSentiment)),
      }));
    }
  }

  // ---- Drain month ----
  const drains = [...monthStats]
    .filter((m) => m.count > 0)
    .sort((a, b) => a.avgSentiment - b.avgSentiment || b.hours - a.hours);
  const drainMonths = drains.filter((m) => m.avgSentiment < 0).slice(0, 2).map(stripEntries);
  if (drains.length > 0) {
    const drain = drains[0];
    if (drain.avgSentiment < 0) {
      const reasons = drain.negatives.slice(0, 4).join(', ') || 'negative entries';
      drafts.push(makeInsight({
        type: 'drain-month',
        title: `Most draining month: ${drain.label}`,
        summary: `${drain.label} was your most draining month (${drain.avgSentiment} avg sentiment across ${drain.count} ${drain.count === 1 ? 'entry' : 'entries'}, ${drain.hours}h logged). Drain signals: ${reasons}. Evidence: ${drain.entries.map((e) => e.id).join(', ')}.`,
        supporting: drain.entries,
        strength: Math.min(1, Math.abs(drain.avgSentiment)),
      }));
    }
  }

  // ---- Turning points ----
  if (turningPoints.length > 0) {
    const support = turningPoints.map((tp) => sorted.find((e) => e.id === tp.id)).filter(Boolean);
    const list = turningPoints.map((tp) => `${tp.monthLabel}: "${sanitizeString(tp.text, 80)}" (${tp.id})`).join('; ');
    drafts.push(makeInsight({
      type: 'turning-point',
      title: turnLabel(turningPoints.length),
      summary: `Notable shifts detected from language cues: ${list}.`,
      supporting: support,
      strength: Math.min(1, 0.5 + turningPoints.length * 0.15),
    }));
  }

  // ---- Abandoned goals ----
  const abandoned = findAbandonedGoals(sorted);
  for (const pair of abandoned.slice(0, 2)) {
    const label = CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (pair.category)]?.label || 'Other';
    drafts.push(makeInsight({
      type: 'abandoned-goal',
      title: `Started then dropped: ${label}`,
      summary: `You started something in ${label} on ${pair.start.monthLabel} (${pair.start.id}) but later logged an abandonment signal on ${pair.abandon.monthLabel} (${pair.abandon.id}): "${sanitizeString(pair.abandon.text, 90)}". Worth asking whether to restart with a smaller scope or intentionally let it go.`,
      supporting: [pair.start, pair.abandon],
      strength: 0.8,
      category: pair.category,
    }));
  }

  // ---- Effort vs satisfaction mismatch ----
  const totalHours = categoryStats.reduce((s, c) => s + c.hours, 0);
  if (totalHours > 0) {
    const mismatches = categoryStats
      .filter((c) => c.count >= 2 && c.hours > 0 && c.hours / totalHours >= 0.25 && c.avgSentiment <= 0.15)
      .sort((a, b) => b.hours - a.hours);
    if (mismatches.length > 0) {
      const m = mismatches[0];
      const hoursShare = Math.round((m.hours / totalHours) * 100);
      drafts.push(makeInsight({
        type: 'effort-mismatch',
        title: `High effort, low return: ${m.label}`,
        summary: `${m.label} consumed ${m.hours}h (${hoursShare}% of logged hours) across ${m.count} entries, yet average sentiment was only ${m.avgSentiment}. This is where effort is over-indexed relative to satisfaction. Evidence: ${m.entries.map((e) => e.id).join(', ')}.`,
        supporting: m.entries,
        strength: Math.min(1, (m.hours / totalHours) + Math.abs(Math.min(0, m.avgSentiment))),
        category: m.category,
      }));
    }
  }

  // ---- Recurring pattern (category spanning multiple months) ----
  for (const cat of categoryStats) {
    const distinctMonths = new Set(cat.entries.map((e) => e.month).filter(Boolean));
    if (cat.count >= 3 && distinctMonths.size >= 3) {
      drafts.push(makeInsight({
        type: 'recurring-pattern',
        title: `Recurring theme: ${cat.label}`,
        summary: `${cat.label} appears in ${cat.count} entries across ${distinctMonths.size} different months, averaging ${cat.avgSentiment} sentiment. It is a defining thread of your year. Evidence: ${cat.entries.slice(0, 6).map((e) => e.id).join(', ')}.`,
        supporting: cat.entries,
        strength: Math.min(1, 0.45 + cat.count * 0.08),
        category: cat.category,
      }));
      break;
    }
  }

  // ---- Recurring stressor phrase ----
  const repeatedDrains = repeatedWords(sorted, NEGATIVE_WORDS).slice(0, 1);
  if (repeatedDrains.length > 0) {
    const word = repeatedDrains[0].word;
    const support = sorted.filter((e) => lower(e.text).includes(lower(word)));
    drafts.push(makeInsight({
      type: 'recurring-pattern',
      title: `Repeating drain signal: "${word}"`,
      summary: `"${word}" appears in ${support.length} separate entries, making it a recurring stressor rather than a one-off. Evidence: ${support.slice(0, 6).map((e) => e.id).join(', ')}.`,
      supporting: support,
      strength: Math.min(1, 0.4 + support.length * 0.1),
    }));
  }

  // ---- Blind spots ----
  const dominant = categoryStats[0];
  if (dominant && dominant.share >= 0.45 && all.length >= 4) {
    const lowCoverage = ['health', 'relationships'].filter((key) => {
      if (key === dominant.category) return false;
      const stat = categoryStats.find((c) => c.category === key);
      return !stat || stat.count <= 1;
    });
    for (const key of lowCoverage) {
      const meta = CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (key)];
      const headline = `${meta.label} is under-logged while ${dominant.label} dominates (${Math.round(dominant.share * 100)}% of entries)`;
      blindSpots.push(headline);
      drafts.push(makeInsight({
        type: 'blind-spot',
        title: `Possible blind spot: ${meta.label}`,
        summary: `${headline}. This may reflect reality or simply missing evidence — either way, ${meta.label.toLowerCase()} deserves a deliberate check. Dominant evidence: ${dominant.entries.slice(0, 4).map((e) => e.id).join(', ')}.`,
        supporting: dominant.entries,
        strength: 0.55,
        category: key,
      }));
    }
  }
  const idStarts = sorted.filter((e) => e.tags?.includes('side-project'));
  if (idStarts.length === 0 && all.length >= 6) {
    // No side-project evidence is not necessarily a blind spot; skip.
  }

  // ---- Thin evidence admission ----
  if (all.length === 0) {
    drafts.push(makeInsight({
      type: 'thin-evidence',
      title: 'Not enough evidence yet',
      summary: 'No entries are available for reflection. Import notes, CSV/TSV, JSON, or Markdown first; any conclusion here would be invented.',
      supporting: [],
      strength: 0,
    }));
  } else if (coverage.gaps.length > 0) {
    const thinMonths = coverage.missingMonths;
    const support = sorted.filter((e) => e.month && thinMonths.includes(e.month));
    drafts.push(makeInsight({
      type: 'thin-evidence',
      title: 'Thin evidence admission',
      summary: `Treat monthly comparisons with caution: ${coverage.gaps.join('; ')}. Conclusions about those periods are explicitly Thin Evidence.`,
      supporting: support.length > 0 ? support : sorted.slice(0, 2),
      strength: 0.2,
    }));
  }

  // Assign stable IDs and sort by confidence score descending (stable order via original index).
  const insights = drafts.map((draft, i) => ({ ...draft, id: `ins-${String(i + 1).padStart(3, '0')}` }))
    .sort((a, b) => b.confidenceScore - a.confidenceScore);

  return {
    insights,
    monthStats: monthStats.map(stripEntries),
    peakMonths,
    drainMonths,
    turningPoints,
    categoryStats: categoryStats.map(stripEntries),
    blindSpots,
    coverageRatio: coverage.coverageRatio,
    totalEntries: all.length,
    generatedAt: Date.now(),
  };
}

/**
 * Remove bulky entry arrays from public report shapes.
 * @param {object} stat Stat with entries.
 * @returns {object} Stat without entries.
 */
function stripEntries(stat) {
  const { entries, positives, negatives, ...rest } = /** @type {Record<string, any>} */ (stat);
  return rest;
}

/**
 * Turning point insight title based on count.
 * @param {number} count Count.
 * @returns {string} Title.
 */
function turnLabel(count) {
  return count === 1 ? 'Turning point' : `Turning points (${count} detected)`;
}

/**
 * Get a plain-language confidence explanation for UI disclosure.
 * @param {Insight} insight Insight.
 * @returns {string} Explanation.
 */
export function explainConfidence(insight) {
  if (!insight) return '';
  const base = `${insight.confidence} confidence (${insight.sampleSize} supporting ${insight.sampleSize === 1 ? 'entry' : 'entries'})`;
  if (insight.confidence === 'Thin Evidence') {
    return `${base}. Treat this as a hypothesis, not a conclusion — add more evidence or context.`;
  }
  return `${base}. Challenged or reshaped insights update the next-year plan immediately.`;
}

/**
 * Count insights by confidence label.
 * @param {Insight[]} insights Insights.
 * @returns {{ Strong: number, Moderate: number, 'Thin Evidence': number }} Counts.
 */
export function summarizeConfidence(insights) {
  const counts = { Strong: 0, Moderate: 0, 'Thin Evidence': 0 };
  for (const insight of Array.isArray(insights) ? insights : []) {
    if (insight.confidence in counts) counts[insight.confidence] += 1;
  }
  return counts;
}

/**
 * Sensitive keyword hints from entry text (for privacy prompts; never auto-applied).
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {Array<{ id: string, hints: string[] }>} Hints per entry.
 */
export function detectPrivacyHints(entries) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const text = lower(e.text);
    const matched = PRIVACY.SENSITIVE_HINTS.filter((kw) => text.includes(lower(kw)));
    if (matched.length > 0) out.push({ id: e.id, hints: matched });
  }
  return out;
}

/**
 * Deterministic count of positive vs negative entries for a quick rollup.
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {{ positive: number, negative: number, neutral: number }} Rollup.
 */
export function sentimentRollup(entries) {
  const rollup = { positive: 0, negative: 0, neutral: 0 };
  for (const e of Array.isArray(entries) ? entries : []) {
    const p = e.sentiment?.polarity;
    if (p === 'positive') rollup.positive += 1;
    else if (p === 'negative') rollup.negative += 1;
    else rollup.neutral += 1;
  }
  return rollup;
}

export { POSITIVE_WORDS, NEGATIVE_WORDS };
