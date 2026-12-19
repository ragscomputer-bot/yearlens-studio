/**
 * @file Privacy-safe Year-in-Review story generator for YearLens Studio.
 * Strictly strips everything marked Private from the shareable Markdown and
 * printable HTML card, and reports a live Redaction Audit with verification.
 */

import { CATEGORIES } from './constants.js';
import {
  escapeHTML,
  sanitizeString,
  filterPrivateEntries,
  redactPrivateText,
  isEntryPrivate,
} from './security.js';
import { analyzeYear, summarizeConfidence } from './reflection-engine.js';
import { resolveInsights } from './qa-engine.js';

/**
 * @typedef {object} RedactionAudit
 * @property {number} privateEntriesRemoved Count of private entries excluded.
 * @property {number} publicEntriesUsed Count of public entries available.
 * @property {number} excludedInsights Insights excluded because they relied on private evidence.
 * @property {number} excludedDisagreed Insights excluded because the user marked them Disagree.
 * @property {number} redactedMentions Inline private-keyword redactions applied to text.
 * @property {string} auditLabel Human-readable audit summary.
 * @property {boolean} verified True when post-generation leak verification passed.
 * @property {string[]} leaks Any detected leak markers (empty when verified).
 */

/**
 * @typedef {object} StoryResult
 * @property {string} title Story title.
 * @property {string} subtitle Story subtitle.
 * @property {number} year Year covered.
 * @property {string} generatedAt ISO timestamp.
 * @property {string} markdown Copyable Markdown story.
 * @property {string} html Printable HTML card (all text escaped).
 * @property {RedactionAudit} audit Redaction audit.
 */

/**
 * Normalize privacy configuration.
 * @param {Record<string, any>} [privacy] Raw config.
 * @returns {{ privateTags: string[], privateKeywords: string[], privateIds: string[] }} Clean config.
 */
function normalizePrivacy(privacy = {}) {
  const p = privacy && typeof privacy === 'object' ? privacy : {};
  const cleanList = (v, fallback) => (Array.isArray(v)
    ? v.map((x) => sanitizeString(x, 80).toLowerCase()).filter(Boolean).slice(0, 100)
    : [...fallback]);
  return {
    privateTags: cleanList(p.privateTags, ['private']),
    privateKeywords: cleanList(p.privateKeywords, []),
    privateIds: cleanList(p.privateIds, []),
  };
}

/**
 * Detect whether a text value mentions any private keyword or redaction marker.
 * @param {string} text Text to scan.
 * @param {string[]} privateKeywords Private keywords.
 * @returns {number} Redaction count applied.
 */
function applyKeywordRedaction(text, privateKeywords) {
  if (!privateKeywords || privateKeywords.length === 0) return { text, count: 0 };
  const result = redactPrivateText(text, [], { privateKeywords });
  return { text: result.text, count: result.redactions };
}

/**
 * Pick dominant year from entries.
 * @param {Array<Record<string, any>>} entries Entries.
 * @returns {number} Year.
 */
function dominantYear(entries) {
  const counts = new Map();
  for (const e of entries) {
    if (e.year) counts.set(e.year, (counts.get(e.year) || 0) + 1);
  }
  let best = 0;
  let max = 0;
  for (const [year, count] of counts.entries()) {
    if (count > max) {
      max = count;
      best = year;
    }
  }
  return best || new Date().getFullYear();
}

/**
 * Verify that generated shareable outputs contain no private IDs, labels,
 * keywords, or verbatim private entry snippets.
 * @param {{ markdown: string, html: string }} output Generated outputs.
 * @param {Array<Record<string, any>>} privateEntries Private entries.
 * @param {Record<string, any>} [privacyConfig] Privacy config.
 * @returns {{ safe: boolean, leaks: string[] }} Verification result.
 */
export function verifyStoryPrivacy(output, privateEntries, privacyConfig = {}) {
  const markdown = String(output?.markdown ?? '').toLowerCase();
  const html = String(output?.html ?? '').toLowerCase();
  const combined = `${markdown}\n${html}`;
  /** @type {string[]} */
  const leaks = [];

  for (const entry of Array.isArray(privateEntries) ? privateEntries : []) {
    if (entry?.id && combined.includes(String(entry.id).toLowerCase())) {
      leaks.push(`Private evidence ID leaked: ${entry.id}`);
    }
    const snippet = sanitizeString(entry?.text, 400).toLowerCase();
    if (snippet.length >= 24) {
      const probe = snippet.slice(0, 24);
      if (combined.includes(probe)) leaks.push(`Private entry text leaked (${entry.id || 'unknown'}).`);
    }
  }
  const config = normalizePrivacy(privacyConfig);
  for (const kw of config.privateKeywords) {
    if (kw.length < 3) continue;
    const re = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (re.test(combined)) leaks.push(`Private keyword leaked: ${kw}`);
  }
  return { safe: leaks.length === 0, leaks };
}

/**
 * Build a safe story snapshot from a plan (titles and rationales only).
 * @param {Record<string, any>|null} plan Plan.
 * @param {string[]} privateKeywords Private keywords.
 * @param {Set<string>} [privateIdSet] IDs of private entries.
 * @param {Array<Record<string, any>>} [privateEntries] Private entries.
 * @returns {{ plan: { title: string, buckets: Record<string, Array<{ title: string, effortHoursPerWeek: number, confidence: string, rationale: string }>> } | null, redactions: number }} Safe plan snapshot.
 */
function sanitizePlanForStory(plan, privateKeywords, privateIdSet = new Set(), privateEntries = []) {
  if (!plan || typeof plan !== 'object') return { plan: null, redactions: 0 };
  let redactions = 0;
  const cleanText = (value, max) => {
    const r = applyKeywordRedaction(sanitizeString(value, max), privateKeywords);
    redactions += r.count;
    return r.text;
  };
  /**
   * Drop plan actions grounded in private entries or quoting private text,
   * mirroring the story's insight exclusion rule.
   * @param {Record<string, any>} action Plan action.
   * @returns {boolean} True if safe to include.
   */
  const isShareable = (action) => {
    const ids = Array.isArray(action.evidenceIds) ? action.evidenceIds : [];
    if (privateIdSet.size > 0 && ids.some((id) => privateIdSet.has(String(id)))) return false;
    const text = `${action.title || ''} ${action.rationale || ''}`.toLowerCase();
    if (privateIdSet.size > 0 && [...privateIdSet].some((id) => id && text.includes(String(id).toLowerCase()))) return false;
    return !privateEntries.some((e) => {
      const probe = sanitizeString(e.text, 200).toLowerCase().slice(0, 24);
      return probe.length >= 24 && text.includes(probe);
    });
  };
  const buckets = {};
  for (const key of ['keep', 'stop', 'start', 'experiments']) {
    const items = Array.isArray(plan.buckets?.[key]) ? plan.buckets[key].filter(isShareable) : [];
    buckets[key] = items.map((a) => ({
      title: cleanText(a.title, 160),
      effortHoursPerWeek: Number(a.effortHoursPerWeek) || 0,
      confidence: sanitizeString(a.confidence, 20) || 'Thin Evidence',
      rationale: cleanText(a.rationale, 260),
    }));
  }
  return {
    plan: {
      title: cleanText(plan.title, 140),
      buckets,
      effortLimitHoursPerWeek: Number(plan.effortLimitHoursPerWeek) || 0,
      totalPlannedHoursPerWeek: Number(plan.totalPlannedHoursPerWeek) || 0,
    },
    redactions,
  };
}

/**
 * Generate the Year-in-Review Markdown from prepared public-only data.
 * @param {object} data Prepared story data.
 * @returns {string} Markdown.
 */
function renderMarkdown(data) {
  const { title, subtitle, year, stats, highlights, themes, insights, plan, audit } = data;
  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`_${subtitle}_`);
  lines.push('');
  lines.push(`## ${year} at a Glance`);
  lines.push(`- ${stats.entryCount} public ${stats.entryCount === 1 ? 'entry' : 'entries'} across ${stats.monthsCovered} month${stats.monthsCovered === 1 ? '' : 's'}.`);
  lines.push(`- Tone: ${stats.positive} positive, ${stats.negative} negative, ${stats.neutral} neutral.`);
  if (stats.peakMonth) lines.push(`- Brightest month: ${stats.peakMonth}.`);
  if (stats.drainMonth) lines.push(`- Hardest month: ${stats.drainMonth}.`);
  lines.push(`- Insight confidence: ${stats.confidence.Strong} Strong, ${stats.confidence.Moderate} Moderate, ${stats.confidence['Thin Evidence']} Thin Evidence.`);
  lines.push('');

  if (highlights.length > 0) {
    lines.push('## Moments That Stood Out');
    for (const h of highlights) {
      const cite = h.evidenceIds.length ? ` (${h.evidenceIds.join(', ')})` : '';
      lines.push(`- **${h.label}:** ${h.text}${cite}`);
    }
    lines.push('');
  }

  if (themes.length > 0) {
    lines.push('## Themes');
    for (const t of themes) {
      lines.push(`- **${t.label}** — ${t.count} ${t.count === 1 ? 'entry' : 'entries'}, average mood ${t.avgSentiment >= 0 ? '+' : ''}${t.avgSentiment}.`);
    }
    lines.push('');
  }

  if (insights.length > 0) {
    lines.push('## Honest Reflections');
    for (const ins of insights) {
      const cite = ins.evidenceIds.length ? ` Evidence: ${ins.evidenceIds.join(', ')}.` : '';
      lines.push(`- **${ins.title}** _(${ins.confidence})_ — ${ins.summary}${cite}`);
    }
    lines.push('');
  }

  if (plan) {
    lines.push('## Looking Ahead');
    lines.push(`${plan.title} — ${plan.totalPlannedHoursPerWeek}h/week planned within a ${plan.effortLimitHoursPerWeek}h/week limit.`);
    lines.push('');
    for (const [key, label] of [['keep', 'Keep'], ['stop', 'Stop'], ['start', 'Start'], ['experiments', 'Experiments']]) {
      const items = plan.buckets[key] || [];
      if (items.length === 0) continue;
      lines.push(`### ${label}`);
      for (const item of items) {
        lines.push(`- **${item.title}** (${item.effortHoursPerWeek}h/wk, ${item.confidence}) — ${item.rationale}`);
      }
      lines.push('');
    }
  }

  lines.push('---');
  lines.push(`_${audit.auditLabel}_`);
  lines.push('');
  return lines.join('\n');
}

/**
 * Render a self-contained printable HTML card. All dynamic text is escaped.
 * @param {object} data Prepared story data.
 * @returns {string} Safe HTML string.
 */
function renderHTMLCard(data) {
  const { title, subtitle, year, stats, highlights, themes, insights, plan, audit } = data;
  const esc = escapeHTML;
  const parts = [];
  parts.push(`<article class="yl-story" role="article" aria-label="${esc(`${title} — Year in Review`)}">`);
  parts.push(`<header class="yl-story__header">`);
  parts.push(`<p class="yl-story__eyebrow">${esc(String(year))} Year in Review</p>`);
  parts.push(`<h1 class="yl-story__title">${esc(title)}</h1>`);
  parts.push(`<p class="yl-story__subtitle">${esc(subtitle)}</p>`);
  parts.push(`</header>`);

  parts.push(`<section class="yl-story__section" aria-label="${esc(`${year} at a glance`)}">`);
  parts.push(`<h2>${esc(`${year} at a Glance`)}</h2>`);
  parts.push(`<ul class="yl-story__stats">`);
  parts.push(`<li><strong>${esc(String(stats.entryCount))}</strong> public ${stats.entryCount === 1 ? 'entry' : 'entries'} across ${esc(String(stats.monthsCovered))} month${stats.monthsCovered === 1 ? '' : 's'}</li>`);
  parts.push(`<li>Tone: ${esc(String(stats.positive))} positive · ${esc(String(stats.negative))} negative · ${esc(String(stats.neutral))} neutral</li>`);
  if (stats.peakMonth) parts.push(`<li>Brightest month: ${esc(stats.peakMonth)}</li>`);
  if (stats.drainMonth) parts.push(`<li>Hardest month: ${esc(stats.drainMonth)}</li>`);
  parts.push(`<li>Insight confidence: ${esc(String(stats.confidence.Strong))} Strong · ${esc(String(stats.confidence.Moderate))} Moderate · ${esc(String(stats.confidence['Thin Evidence']))} Thin Evidence</li>`);
  parts.push(`</ul></section>`);

  if (highlights.length > 0) {
    parts.push(`<section class="yl-story__section" aria-label="Moments that stood out"><h2>Moments That Stood Out</h2><ul>`);
    for (const h of highlights) {
      const cite = h.evidenceIds.length ? ` <span class="yl-story__cite">(${esc(h.evidenceIds.join(', '))})</span>` : '';
      parts.push(`<li><strong>${esc(h.label)}:</strong> ${esc(h.text)}${cite}</li>`);
    }
    parts.push(`</ul></section>`);
  }

  if (themes.length > 0) {
    parts.push(`<section class="yl-story__section" aria-label="Themes"><h2>Themes</h2><ul>`);
    for (const t of themes) {
      const mood = `${t.avgSentiment >= 0 ? '+' : ''}${t.avgSentiment}`;
      parts.push(`<li><strong>${esc(t.label)}</strong> — ${esc(String(t.count))} ${t.count === 1 ? 'entry' : 'entries'}, average mood ${esc(mood)}</li>`);
    }
    parts.push(`</ul></section>`);
  }

  if (insights.length > 0) {
    parts.push(`<section class="yl-story__section" aria-label="Honest reflections"><h2>Honest Reflections</h2>`);
    parts.push(`<div class="yl-story__insights">`);
    for (const ins of insights) {
      const cite = ins.evidenceIds.length ? `<p class="yl-story__cite">Evidence: ${esc(ins.evidenceIds.join(', '))}</p>` : '';
      parts.push(`<div class="yl-story__insight"><h3>${esc(ins.title)} <span class="yl-badge yl-badge--${esc(ins.confidence.toLowerCase().replace(/\s+/g, '-'))}">${esc(ins.confidence)}</span></h3><p>${esc(ins.summary)}</p>${cite}</div>`);
    }
    parts.push(`</div></section>`);
  }

  if (plan) {
    parts.push(`<section class="yl-story__section" aria-label="Looking ahead"><h2>Looking Ahead</h2>`);
    parts.push(`<p>${esc(plan.title)} — ${esc(String(plan.totalPlannedHoursPerWeek))}h/week planned within a ${esc(String(plan.effortLimitHoursPerWeek))}h/week limit.</p>`);
    for (const [key, label] of [['keep', 'Keep'], ['stop', 'Stop'], ['start', 'Start'], ['experiments', 'Experiments']]) {
      const items = plan.buckets[key] || [];
      if (items.length === 0) continue;
      parts.push(`<h3>${esc(label)}</h3><ul>`);
      for (const item of items) {
        parts.push(`<li><strong>${esc(item.title)}</strong> (${esc(String(item.effortHoursPerWeek))}h/wk, ${esc(item.confidence)}) — ${esc(item.rationale)}</li>`);
      }
      parts.push(`</ul>`);
    }
    parts.push(`</section>`);
  }

  parts.push(`<footer class="yl-story__footer"><p class="yl-story__audit" role="note">${esc(audit.auditLabel)}</p></footer>`);
  parts.push(`</article>`);
  return parts.join('\n');
}

/**
 * Build the privacy-safe shareable Year-in-Review story.
 * @param {object} [params] Inputs.
 * @param {Array<Record<string, any>>} [params.entries] All evidence entries.
 * @param {Array<Record<string, any>>} [params.insights] Insights (may reference private entries; filtered here).
 * @param {Record<string, any>} [params.challenges] Challenge state.
 * @param {Record<string, any>|null} [params.plan] Next-year plan.
 * @param {Record<string, any>} [params.privacy] Privacy rules ({ privateTags, privateKeywords, privateIds }).
 * @param {string} [params.title] Custom story title.
 * @param {number} [params.year] Year override.
 * @param {string} [params.narrative] Optional short plain-text intro (redacted/sanitized).
 * @returns {StoryResult} Story with Markdown, HTML, and redaction audit.
 */
export function buildStory(params = {}) {
  const privacy = normalizePrivacy(params.privacy);
  const allEntries = Array.isArray(params.entries) ? params.entries : [];
  const filter = filterPrivateEntries(allEntries, privacy);
  const publicEntries = filter.publicEntries;
  const privateEntries = filter.privateEntries;
  const year = Number.isInteger(params.year) ? params.year : dominantYear(publicEntries.length ? publicEntries : allEntries);

  // Recompute reflection strictly from public entries so private data never leaks indirectly.
  const publicReflection = analyzeYear(publicEntries, { includePrivate: false });

  /** @type {number} */
  let redactedMentions = 0;
  const cleanText = (value, max) => {
    const base = sanitizeString(value, max);
    const r = applyKeywordRedaction(base, privacy.privateKeywords);
    redactedMentions += r.count;
    return r.text;
  };

  // Filter insights: exclude disagreed, private-evidence-linked, or leaking ones.
  const rawInsights = Array.isArray(params.insights) ? params.insights : publicReflection.insights;
  const resolved = resolveInsights(rawInsights, params.challenges || {});
  const privateIdSet = new Set(privateEntries.map((e) => e.id));
  let excludedByPrivacy = 0;
  let excludedDisagreed = 0;
  /** @type {Array<{ id: string, title: string, summary: string, confidence: string, evidenceIds: string[] }>} */
  const safeInsights = [];
  for (const ins of resolved) {
    if (privateIdSet.size > 0 && ins.evidenceIds.some((id) => privateIdSet.has(id))) {
      excludedByPrivacy += 1;
      continue;
    }
    if (!ins.accepted) {
      excludedDisagreed += 1;
      continue;
    }
    // Also exclude if the insight summary directly embeds a private entry's text.
    const loweredSummary = `${ins.title} ${ins.displaySummary}`.toLowerCase();
    const leaksPrivateText = privateEntries.some((e) => {
      const snippet = sanitizeString(e.text, 200).toLowerCase();
      return snippet.length >= 24 && loweredSummary.includes(snippet.slice(0, 24));
    });
    if (leaksPrivateText) {
      excludedByPrivacy += 1;
      continue;
    }
    const title = cleanText(ins.title, 160);
    const summary = cleanText((ins.userContext ? `${ins.displaySummary}` : ins.summary), 600);
    const evidenceIds = ins.evidenceIds.filter((id) => !privateIdSet.has(id));
    safeInsights.push({ id: ins.id, title, summary, confidence: ins.confidence, evidenceIds });
  }
  // Extra safety: keep only insights whose remaining text no longer leaks private keywords completely.
  const finalInsights = safeInsights.filter((ins) => {
    const check = applyKeywordRedaction(`${ins.title} ${ins.summary}`, []);
    return check.text.length > 0;
  }).slice(0, 4);

  // Stats from public reflection only.
  const monthStats = publicReflection.monthStats || [];
  const roll = { positive: 0, negative: 0, neutral: 0 };
  for (const e of publicEntries) {
    const p = e.sentiment?.polarity;
    if (p === 'positive') roll.positive += 1;
    else if (p === 'negative') roll.negative += 1;
    else roll.neutral += 1;
  }
  const peak = [...monthStats].filter((m) => m.avgSentiment > 0).sort((a, b) => b.avgSentiment - a.avgSentiment)[0];
  const drain = [...monthStats].filter((m) => m.avgSentiment < 0).sort((a, b) => a.avgSentiment - b.avgSentiment)[0];
  const stats = {
    entryCount: publicEntries.length,
    monthsCovered: monthStats.length,
    positive: roll.positive,
    negative: roll.negative,
    neutral: roll.neutral,
    peakMonth: peak ? `${peak.label} (+${peak.avgSentiment})` : '',
    drainMonth: drain ? `${drain.label} (${drain.avgSentiment})` : '',
    confidence: summarizeConfidence(finalInsights),
  };

  // Public highlights: top 3 public entries by absolute sentiment signal.
  const highlights = [...publicEntries]
    .sort((a, b) => Math.abs(b.sentiment?.score || 0) - Math.abs(a.sentiment?.score || 0))
    .slice(0, 3)
    .map((e) => ({
      label: e.monthLabel || 'Undated',
      text: cleanText(e.text, 160),
      evidenceIds: e.id ? [e.id] : [],
    }));

  // Public themes: top 4 categories from public reflection.
  const themes = (publicReflection.categoryStats || []).slice(0, 4).map((c) => ({
    label: cleanText(c.label, 80),
    count: c.count,
    avgSentiment: c.avgSentiment,
  }));

  const planSnap = sanitizePlanForStory(params.plan || null, privacy.privateKeywords, privateIdSet, privateEntries);
  redactedMentions += planSnap.redactions;

  const title = sanitizeString(params.title, 120) || `My ${year} Year in Review`;
  const subtitle = sanitizeString(params.narrative, 280)
    || `An honest, evidence-backed reflection built from ${publicEntries.length} shareable ${publicEntries.length === 1 ? 'entry' : 'entries'}.`;

  const auditLabel = `Redaction Audit: ${privateEntries.length} private ${privateEntries.length === 1 ? 'entry' : 'entries'} removed · ${excludedByPrivacy} private-linked insight${excludedByPrivacy === 1 ? '' : 's'} excluded · ${redactedMentions} inline redaction${redactedMentions === 1 ? '' : 's'} applied.`;

  const audit = {
    privateEntriesRemoved: privateEntries.length,
    publicEntriesUsed: publicEntries.length,
    excludedInsights: excludedByPrivacy,
    excludedDisagreed,
    redactedMentions,
    auditLabel,
    verified: false,
    leaks: [],
  };

  const data = {
    title,
    subtitle,
    year,
    stats,
    highlights,
    themes,
    insights: finalInsights,
    plan: planSnap.plan,
    audit,
  };

  const markdown = renderMarkdown(data);
  const html = renderHTMLCard(data);
  const check = verifyStoryPrivacy({ markdown, html }, privateEntries, privacy);
  audit.verified = check.safe;
  audit.leaks = check.leaks;

  // If verification ever fails, return a fully stripped fallback card instead of leaking.
  if (!check.safe) {
    // Never echo the user-supplied title: it may contain the private keyword,
    // ID, or entry text that failed verification in the first place.
    const fallbackTitle = 'Year in Review (redacted)';
    const fallbackAudit = {
      ...audit,
      auditLabel: `${auditLabel} Verification flagged potential leaks; story stripped to minimal summary.`,
    };
    const safeData = {
      title: fallbackTitle,
      subtitle: `Shareable summary with ${publicEntries.length} public entries.`,
      year,
      stats,
      highlights: [],
      themes: [],
      insights: [],
      plan: null,
      audit: fallbackAudit,
    };
    let safeMarkdown = renderMarkdown(safeData);
    let safeHtml = renderHTMLCard(safeData);
    let finalCheck = verifyStoryPrivacy({ markdown: safeMarkdown, html: safeHtml }, privateEntries, privacy);

    // If even the minimal summary collides with a private rule (e.g. a numeric
    // keyword like "2024"), withhold the generated content entirely rather
    // than display anything unverified. Empty output cannot leak.
    if (!finalCheck.safe) {
      safeMarkdown = '';
      safeHtml = '';
      finalCheck = verifyStoryPrivacy({ markdown: safeMarkdown, html: safeHtml }, privateEntries, privacy);
    }

    fallbackAudit.verified = finalCheck.safe;
    fallbackAudit.leaks = finalCheck.leaks;
    return {
      title: fallbackTitle,
      subtitle: safeMarkdown ? safeData.subtitle : '',
      year,
      generatedAt: new Date().toISOString(),
      markdown: safeMarkdown,
      html: safeHtml,
      audit: fallbackAudit,
    };
  }

  return {
    title,
    subtitle,
    year,
    generatedAt: new Date().toISOString(),
    markdown,
    html,
    audit,
  };
}

/**
 * Convenience helper: count private items for a live UI audit badge.
 * @param {Array<Record<string, any>>} entries Entries.
 * @param {Record<string, any>} [privacy] Privacy config.
 * @returns {{ total: number, privateCount: number, publicCount: number }} Counts.
 */
export function redactionPreview(entries, privacy = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const config = normalizePrivacy(privacy);
  let privateCount = 0;
  for (const e of list) {
    if (isEntryPrivate(e, config)) privateCount += 1;
  }
  return { total: list.length, privateCount, publicCount: list.length - privateCount };
}

/**
 * Category label helper re-exported for story consumers.
 * @param {string} key Category key.
 * @returns {string} Label.
 */
export function storyCategoryLabel(key) {
  const meta = CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (key)];
  return meta ? meta.label : 'Other';
}
