#!/usr/bin/env node
/**
 * @file Zero-dependency automated test suite for YearLens Studio.
 * Run with `node test.js`. Uses only Node's built-in `assert` module.
 */

import assert from 'node:assert/strict';
import {
  escapeHTML,
  sanitizeHTML,
  sanitizeString,
  sanitizeNumber,
  setSanitizedHTML,
  isEntryPrivate,
  filterPrivateEntries,
  redactPrivateText,
  normalizeDate,
  ingestText,
  ingestRows,
  parseCSV,
  parseTSV,
  parseJSON,
  parseMarkdown,
  parseFreeform,
  detectThinEvidence,
  analyzeYear,
  computeConfidence,
  matchIntent,
  answerQuestion,
  applyChallenge,
  resolveInsights,
  buildSynthesis,
  createChallengeState,
  generatePlan,
  buildStory,
  verifyStoryPrivacy,
  setApiKey,
  clearApiKey,
  hasApiKey,
  getMaskedApiKey,
  getAIStatus,
  askQuestion,
  buildEvidenceDigest,
  createEmptyWorkspace,
  normalizeWorkspace,
  exportWorkspaceJSON,
  importWorkspaceJSON,
  saveWorkspace,
  loadWorkspace,
  clearWorkspace,
  stripSecrets,
  isForbiddenKey,
  DEMO_DATASETS,
  INGESTION,
  CONFIDENCE,
} from './src/index.js';
import { debounce, validateUploadFile, cacheElements, ELEMENT_IDS } from './src/ui-events.js';

/* ------------------------------ tiny runner ------------------------------ */

/** @type {Array<{ name: string, tests: Array<{ name: string, fn: () => any }> }>} */
const suites = [];
let currentSuite = null;

/**
 * Register a test suite.
 * @param {string} name Suite name.
 * @param {() => void} register Callback calling `test(...)`.
 * @returns {void}
 */
function suite(name, register) {
  currentSuite = { name, tests: [] };
  suites.push(currentSuite);
  register();
  currentSuite = null;
}

/**
 * Register a test within the active suite.
 * @param {string} name Test name.
 * @param {() => any} fn Test body (sync or async).
 * @returns {void}
 */
function test(name, fn) {
  if (!currentSuite) throw new Error('test() called outside suite()');
  currentSuite.tests.push({ name, fn });
}

/**
 * Sleep helper for debounce tests.
 * @param {number} ms Milliseconds.
 * @returns {Promise<void>} Resolves after delay.
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create a minimal in-memory Storage mock.
 * @returns {{ map: Map<string, string>, getItem: Function, setItem: Function, removeItem: Function, get length(): number }} Mock storage.
 */
function makeMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(k); },
    get length() { return map.size; },
  };
}

/** Ingest the personal demo dataset once for reuse. */
const personalRows = DEMO_DATASETS.personal.rows();
const personalIngest = ingestRows(personalRows, { defaultYear: 2024, format: 'json' });
const personalEntries = personalIngest.entries;

/* ------------------------------ 1. security ------------------------------ */

suite('1. security.js — escaping, sanitization, privacy redaction', () => {
  test('escapeHTML escapes &, <, >, quotes, and backticks', () => {
    const out = escapeHTML('<img src=x onerror="alert(\'x\')"> & `code`');
    assert.ok(!out.includes('<'));
    assert.ok(!out.includes('>'));
    assert.ok(out.includes('&lt;img'));
    assert.ok(out.includes('&amp;'));
    assert.ok(out.includes('&#39;'));
    assert.ok(out.includes('&#96;'));
  });

  test('sanitizeHTML strips scripts, event handlers, and javascript: URLs', () => {
    const dirty = '<p onclick="steal()">Hello <script>alert(1)</script><a href="javascript:alert(2)">link</a></p><img src=x onerror=alert(3)>';
    const clean = sanitizeHTML(dirty);
    assert.ok(!/script/i.test(clean), 'script tag removed');
    assert.ok(!/onclick/i.test(clean), 'event handler removed');
    assert.ok(!/onerror/i.test(clean), 'onerror removed');
    assert.ok(!/javascript:/i.test(clean), 'javascript URL removed');
    assert.ok(clean.includes('<p>Hello'));
    assert.ok(clean.includes('<a>link</a>'));
  });

  test('sanitizeHTML keeps allowed formatting and safe links', () => {
    const clean = sanitizeHTML('<p><strong>Bold</strong> <a href="https://example.com" title="ok">site</a></p>');
    assert.equal(clean, '<p><strong>Bold</strong> <a href="https://example.com" title="ok">site</a></p>');
  });

  test('setSanitizedHTML writes only sanitized markup', () => {
    const fakeEl = { innerHTML: '' };
    const ok = setSanitizedHTML(fakeEl, '<p>Safe</p><script>alert(1)</script>');
    assert.equal(ok, true);
    assert.ok(fakeEl.innerHTML.includes('<p>Safe</p>'));
    assert.ok(!/script/i.test(fakeEl.innerHTML));
    assert.equal(setSanitizedHTML(null, '<p>x</p>'), false);
  });

  test('sanitizeString strips angle brackets/control chars and enforces length', () => {
    const out = sanitizeString('  <b>Hello</b>\u0000 World  ', 10);
    assert.equal(out.length <= 10, true);
    assert.ok(!out.includes('<') && !out.includes('>'));
    assert.equal(sanitizeString(null), '');
  });

  test('sanitizeNumber parses currency strings, clamps, and rounds', () => {
    assert.equal(sanitizeNumber('$1,234.567', { max: 2000 }), 1234.57);
    assert.equal(sanitizeNumber('9999', { max: 100 }), 100);
    assert.equal(sanitizeNumber('abc', { fallback: 7 }), 7);
    assert.equal(sanitizeNumber(-5, { min: 0 }), 0);
  });

  test('privacy helpers detect and filter private entries', () => {
    const entries = [
      { id: 'ev-001', text: 'Public note', tags: [], private: false },
      { id: 'ev-002', text: 'Private flag', tags: [], private: true },
      { id: 'ev-003', text: 'Tagged secret', tags: ['private'], private: false },
      { id: 'ev-004', text: 'Contains salary info', tags: [], private: false },
      { id: 'ev-005', text: 'Explicit ID', tags: [], private: false },
    ];
    const config = { privateTags: ['private'], privateKeywords: ['salary'], privateIds: ['ev-005'] };
    assert.equal(isEntryPrivate(entries[0], config), false);
    assert.equal(isEntryPrivate(entries[1], config), true);
    assert.equal(isEntryPrivate(entries[2], config), true);
    assert.equal(isEntryPrivate(entries[3], config), true);
    assert.equal(isEntryPrivate(entries[4], config), true);
    const filtered = filterPrivateEntries(entries, config);
    assert.deepEqual(filtered.publicEntries.map((e) => e.id), ['ev-001']);
    assert.equal(filtered.removedCount, 4);
    assert.deepEqual(filtered.removedIds, ['ev-002', 'ev-003', 'ev-004', 'ev-005']);
  });

  test('redactPrivateText replaces private IDs and keywords', () => {
    const res = redactPrivateText('See ev-002 and the salary discussion about salary.', [{ id: 'ev-002' }], { privateKeywords: ['salary'] });
    assert.ok(!res.text.includes('ev-002'));
    assert.ok(!/salary/i.test(res.text));
    assert.ok(res.text.includes('[REDACTED]'));
    assert.equal(res.redactions, 3);
  });
});

/* --------------------------- 2. ingestion-engine --------------------------- */

suite('2. ingestion-engine.js — parsing, IDs, dates, thin evidence', () => {
  test('parseCSV handles quoted fields with commas', () => {
    const rows = parseCSV('date,text,category,hours,private\n2024-01-05,"Shipped launch, felt proud",work,12,true\n');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].text, 'Shipped launch, felt proud');
    assert.equal(rows[0].private, 'true');
  });

  test('parseTSV and ingestText assign ev-001… IDs', () => {
    const tsv = 'date\ttext\tcategory\thours\n2024-02-01\tGym session, energized\thealth\t1\n2024-02-10\tWrote blog draft\tcreative\t3\n';
    const parsed = parseTSV(tsv);
    assert.equal(parsed.length, 2);
    const result = ingestText(tsv, { filename: 'log.tsv' });
    assert.equal(result.format, 'tsv');
    assert.deepEqual(result.entries.map((e) => e.id), ['ev-001', 'ev-002']);
    assert.equal(result.entries[0].text, 'Gym session, energized');
    assert.equal(result.entries[0].category, 'health');
    assert.equal(result.entries[1].hours, 3);
  });

  test('parseJSON accepts arrays and { entries } wrappers', () => {
    const arr = parseJSON('[{"date":"2024-03-01","text":"Read a book"}]');
    assert.equal(arr.rows.length, 1);
    const wrapped = parseJSON('{"entries":[{"date":"2024-03-02","text":"Team dinner"}]}');
    assert.equal(wrapped.rows.length, 1);
    const bad = parseJSON('{not json');
    assert.equal(bad.rows.length, 0);
    assert.ok(bad.warnings.length > 0);
  });

  test('parseMarkdown and parseFreeform extract dated bullets and paragraphs', () => {
    const md = '# Notes\n\n- 2024-04-10: Started a writing habit, felt motivated.\n- 2024-04-22: Finished draft, proud.\n';
    const mdResult = ingestText(md, { filename: 'notes.md' });
    assert.equal(mdResult.format, 'markdown');
    assert.equal(mdResult.entries.length, 2);
    assert.equal(mdResult.entries[0].date, '2024-04-10');
    assert.ok(mdResult.entries[0].text.startsWith('Started a writing habit'));

    const notes = '2024-05-01: Walked in the park, calm and refreshed.\n\n2024-05-19: Missed deadline, stressed and tired.\n';
    const noteResult = ingestText(notes, { filename: 'notes.txt' });
    assert.equal(noteResult.format, 'notes');
    assert.equal(noteResult.entries.length, 2);
    assert.equal(noteResult.entries[1].id, 'ev-002');
    assert.equal(noteResult.entries[1].category, 'work');
  });

  test('normalizeDate handles ISO, month-name, slash, and month-only formats', () => {
    assert.equal(normalizeDate('2024-02-03').iso, '2024-02-03');
    assert.equal(normalizeDate('March 22, 2024').iso, '2024-03-22');
    assert.equal(normalizeDate('3 Feb 2024').iso, '2024-02-03');
    assert.equal(normalizeDate('03/22/2024').iso, '2024-03-22');
    const monthOnly = normalizeDate('2024-07');
    assert.equal(monthOnly.monthOnly, true);
    assert.equal(monthOnly.iso, '2024-07-01');
    assert.equal(normalizeDate('not a date').valid, false);
  });

  test('detectThinEvidence flags missing and thin months plus overall sparsity', () => {
    const sparse = ingestText('2024-01-04: One lonely entry about work.', { defaultYear: 2024 });
    assert.equal(sparse.entries.length, 1);
    const report = sparse.thinEvidence;
    assert.equal(report.overallThin, true);
    assert.equal(report.missingMonths.length, 11);
    assert.deepEqual(report.thinMonths, [1]);
    assert.ok(report.badges.some((b) => b.startsWith('Thin Evidence')));
    assert.ok(report.badges.some((b) => b.startsWith('No Data')));
    assert.ok(report.coverageRatio < 0.2);
  });

  test('personal demo dataset ingests with expected IDs and thin coverage gaps', () => {
    assert.equal(personalEntries.length, 18);
    assert.equal(personalEntries[0].id, 'ev-001');
    assert.equal(personalEntries[17].id, 'ev-018');
    assert.equal(personalEntries.filter((e) => e.private).length, 4);
    const report = detectThinEvidence(personalEntries);
    assert.equal(report.overallThin, false);
    assert.equal(report.missingMonths.length, 0);
  });
});

/* -------------------------- 3. reflection-engine -------------------------- */

suite('3. reflection-engine.js — patterns, turning points, blind spots, honesty', () => {
  const reflection = analyzeYear(personalEntries, { includePrivate: true });

  test('detects peak and drain months with cited evidence IDs', () => {
    assert.ok(reflection.peakMonths.length >= 1);
    assert.equal(reflection.peakMonths[0].month, 1); // January
    assert.ok(reflection.drainMonths.length >= 1);
    assert.equal(reflection.drainMonths[0].month, 6); // June
    const peak = reflection.insights.find((i) => i.type === 'peak-month');
    const drain = reflection.insights.find((i) => i.type === 'drain-month');
    assert.ok(peak, 'peak insight exists');
    assert.ok(drain, 'drain insight exists');
    assert.ok(peak.evidenceIds.includes('ev-001'));
    assert.ok(drain.evidenceIds.includes('ev-009') && drain.evidenceIds.includes('ev-010'));
    assert.ok(['Strong', 'Moderate', 'Thin Evidence'].includes(drain.confidence));
  });

  test('every evidence-backed insight cites evidence IDs and valid confidence', () => {
    assert.ok(reflection.insights.length >= 4);
    for (const ins of reflection.insights) {
      assert.ok(Array.isArray(ins.evidenceIds));
      if (ins.sampleSize > 0) assert.ok(ins.evidenceIds.length > 0, `${ins.title} should cite evidence`);
      assert.ok(['Strong', 'Moderate', 'Thin Evidence'].includes(ins.confidence));
      assert.ok(ins.confidenceScore >= 0 && ins.confidenceScore <= 1);
    }
  });

  test('detects turning points and abandoned goals', () => {
    assert.ok(reflection.turningPoints.length >= 1);
    assert.ok(reflection.turningPoints.length <= 3);
    const abandoned = reflection.insights.find((i) => i.type === 'abandoned-goal');
    assert.ok(abandoned, 'abandoned goal insight exists');
    assert.ok(abandoned.evidenceIds.includes('ev-002') && abandoned.evidenceIds.includes('ev-009'));
  });

  test('fills thin-evidence insight only when honest gaps exist', () => {
    assert.equal(reflection.insights.find((i) => i.type === 'thin-evidence'), undefined, 'full-year personal demo covers all months');
    const sparseEntries = ingestRows([
      { date: '2024-01-10', text: 'Started running, proud.', category: 'health' },
      { date: '2024-01-20', text: 'Work crunch, exhausted.', category: 'work' },
    ]).entries;
    const sparse = analyzeYear(sparseEntries);
    const thin = sparse.insights.find((i) => i.type === 'thin-evidence');
    assert.ok(thin, 'thin-evidence admission exists');
    assert.ok(['Moderate', 'Thin Evidence'].includes(thin.confidence));
    assert.match(thin.summary, /caution|Thin Evidence/i);
    assert.match(thin.summary, /No entries for/);
  });

  test('empty input produces explicit Thin Evidence admission, never invented insight', () => {
    const empty = analyzeYear([]);
    assert.equal(empty.totalEntries, 0);
    assert.equal(empty.insights.length, 1);
    assert.equal(empty.insights[0].type, 'thin-evidence');
    assert.equal(empty.insights[0].confidence, 'Thin Evidence');
    assert.deepEqual(empty.insights[0].evidenceIds, []);
  });

  test('blind spots flagged when one category dominates', () => {
    const rows = [
      { date: '2024-01-05', text: 'Work sprint, shipped project.', category: 'work', hours: 40 },
      { date: '2024-02-05', text: 'Work deadline, stressed.', category: 'work', hours: 45 },
      { date: '2024-03-05', text: 'Work launch, proud.', category: 'work', hours: 50 },
      { date: '2024-04-05', text: 'Work review, tired.', category: 'work', hours: 42 },
      { date: '2024-05-05', text: 'Work planning, focused.', category: 'work', hours: 38 },
    ];
    const report = analyzeYear(ingestRows(rows).entries);
    assert.ok(report.blindSpots.length >= 1);
    const blind = report.insights.find((i) => i.type === 'blind-spot');
    assert.ok(blind, 'blind-spot insight exists');
    assert.ok(blind.evidenceIds.length > 0);
  });

  test('computeConfidence maps thresholds to Strong / Moderate / Thin Evidence', () => {
    assert.equal(computeConfidence(4, 1).label, 'Strong');
    assert.equal(computeConfidence(2, 0.8).label, 'Moderate');
    assert.equal(computeConfidence(1, 1).label, 'Thin Evidence');
    assert.equal(computeConfidence(0, 0).label, 'Thin Evidence');
    assert.equal(CONFIDENCE.STRONG.label, 'Strong');
  });
});

/* ------------------------------ 4. qa-engine ------------------------------ */

suite('4. qa-engine.js — offline intent Q&A and challenge/reshape state', () => {
  const reflection = analyzeYear(personalEntries, { includePrivate: true });

  test('matches "which months drained me most, and why?" to drain-months', () => {
    const match = matchIntent('Which months drained me most, and why?');
    assert.equal(match.intent, 'drain-months');
    const answer = answerQuestion('Which months drained me most, and why?', { entries: personalEntries, reflection });
    assert.equal(answer.intent, 'drain-months');
    assert.equal(answer.offline, true);
    assert.match(answer.answer, /June/);
    assert.ok(answer.evidenceIds.includes('ev-009'));
    assert.ok(answer.evidence.some((e) => e.id === 'ev-009' && e.date === '2024-06-07'));
  });

  test('matches effort-return, peak, turning points, and blind-spot questions', () => {
    assert.equal(matchIntent('Where did I spend the most energy for the least return?').intent, 'effort-return');
    assert.equal(matchIntent('What was my best month?').intent, 'peak-months');
    assert.equal(matchIntent('What were my turning points?').intent, 'turning-points');
    assert.equal(matchIntent('What might I be blind to?').intent, 'blind-spots');
  });

  test('effort-return answer cites evidence and names the over-indexed category', () => {
    const answer = answerQuestion('Where did I spend the most energy for the least return?', { entries: personalEntries, reflection });
    assert.equal(answer.intent, 'effort-return');
    assert.match(answer.answer, /Work & Career/);
    assert.ok(answer.evidenceIds.length > 0);
  });

  test('applyChallenge supports disagree, add-context, adjust-weight, restore immutably', () => {
    const target = reflection.insights[0].id;
    const base = createChallengeState();
    const d = applyChallenge(base, target, 'disagree');
    assert.equal(d.ok, true);
    assert.deepEqual(base, {}, 'original state not mutated');
    assert.equal(d.record.status, 'disagreed');
    const resolvedDis = resolveInsights(reflection.insights, d.challenges);
    const disInsight = resolvedDis.find((i) => i.id === target);
    assert.equal(disInsight.accepted, false);
    assert.equal(disInsight.effectiveWeight, 0);
    const synthDis = buildSynthesis(resolvedDis);
    assert.ok(synthDis.disputed.some((i) => i.id === target));

    const c = applyChallenge(d.challenges, target, 'add-context', { context: 'That month included a planned sabbatical.' });
    assert.equal(c.ok, true);
    assert.equal(c.record.status, 'context-added');
    const resolvedCtx = resolveInsights(reflection.insights, c.challenges);
    const ctxInsight = resolvedCtx.find((i) => i.id === target);
    assert.equal(ctxInsight.accepted, true);
    assert.ok(ctxInsight.displaySummary.includes('planned sabbatical'));

    const w = applyChallenge(c.challenges, target, 'adjust-weight', { weight: 2.5 });
    assert.equal(w.record.status, 'weight-adjusted');
    const resolvedW = resolveInsights(reflection.insights, w.challenges).find((i) => i.id === target);
    assert.equal(resolvedW.effectiveWeight, 2.5);

    const clamped = applyChallenge(w.challenges, target, 'adjust-weight', { weight: 99 });
    assert.equal(clamped.record.weight, 3);

    const restored = applyChallenge(w.challenges, target, 'restore');
    assert.equal(restored.ok, true);
    assert.deepEqual(restored.challenges, {});
    const resolvedRestored = resolveInsights(reflection.insights, restored.challenges).find((i) => i.id === target);
    assert.equal(resolvedRestored.status, 'accepted');
    assert.equal(resolvedRestored.effectiveWeight, 1);
  });

  test('applyChallenge rejects unknown actions and missing IDs', () => {
    assert.equal(applyChallenge({}, 'ins-001', 'explode').ok, false);
    assert.equal(applyChallenge({}, '', 'disagree').ok, false);
  });

  test('privacy summary intent reports private count and shares no private text', () => {
    const ans = answerQuestion('How many private entries will be redacted?', { entries: personalEntries, reflection });
    assert.equal(ans.intent, 'privacy');
    assert.match(ans.answer, /4 of 18 entries are marked Private/);
    assert.equal(ans.evidenceIds.length, 0);
  });
});

/* ---------------------------- 5. planner-engine ---------------------------- */

suite('5. planner-engine.js — Keep/Stop/Start/Experiments, quarters, effort, reshapes', () => {
  const reflection = analyzeYear(personalEntries, { includePrivate: true });
  const plan = generatePlan({ entries: personalEntries, insights: reflection.insights, challenges: {}, effortLimitHoursPerWeek: 6, nextYear: 2025 });

  test('generates all four buckets with actions', () => {
    for (const bucket of ['keep', 'stop', 'start', 'experiments']) {
      assert.ok(Array.isArray(plan.buckets[bucket]), `${bucket} bucket exists`);
      assert.ok(plan.buckets[bucket].length >= 1, `${bucket} bucket has at least one action`);
    }
    assert.match(plan.title, /2025/);
    const all = Object.values(plan.buckets).flat();
    assert.ok(all.length <= 5, 'respects MAX_ACTIVE_INITIATIVES');
    for (const action of all) {
      assert.ok(action.id.startsWith('act-'));
      assert.ok(action.title.length > 0 && action.rationale.length > 0);
      assert.ok(action.effortHoursPerWeek >= 0.25);
      assert.ok(['Strong', 'Moderate', 'Thin Evidence'].includes(action.confidence));
    }
  });

  test('Q1–Q4 milestones exist with action or review details', () => {
    for (const q of ['Q1', 'Q2', 'Q3', 'Q4']) {
      assert.ok(Array.isArray(plan.quarters[q]), `${q} exists`);
      assert.ok(plan.quarters[q].length >= 1, `${q} has milestones`);
      for (const ms of plan.quarters[q]) {
        assert.equal(ms.quarter, q);
        assert.ok(ms.id.startsWith('ms-'));
        assert.ok(ms.title.includes(q));
        assert.ok(ms.detail.length > 10);
      }
    }
  });

  test('effort allocation stays within the weekly limit', () => {
    assert.ok(plan.totalPlannedHoursPerWeek <= 6);
    assert.equal(plan.effortLimitHoursPerWeek, 6);
    const sum = Object.values(plan.buckets).flat().reduce((s, a) => s + a.effortHoursPerWeek, 0);
    assert.equal(Math.round(sum * 100) / 100, plan.totalPlannedHoursPerWeek);
    assert.ok(plan.guardrails.some((g) => g.includes('6h')));
    // Tiny limit still respected.
    const tiny = generatePlan({ entries: personalEntries, insights: reflection.insights, effortLimitHoursPerWeek: 1, nextYear: 2025 });
    assert.ok(tiny.totalPlannedHoursPerWeek <= 1);
    assert.ok(tiny.totalPlannedHoursPerWeek > 0);
  });

  test('disagree excludes an insight from plan and is listed in excluded', () => {
    const target = reflection.insights.find((i) => i.type === 'peak-month');
    const ch = applyChallenge({}, target.id, 'disagree').challenges;
    const reshaped = generatePlan({ entries: personalEntries, insights: reflection.insights, challenges: ch, effortLimitHoursPerWeek: 6, nextYear: 2025 });
    assert.ok(reshaped.excluded.some((e) => e.insightId === target.id));
    assert.ok(!reshaped.evidenceBasis.some((b) => b.insightId === target.id));
    assert.ok(!Object.values(reshaped.buckets).flat().some((a) => a.sourceInsightId === target.id));
    assert.ok(reshaped.synthesis.includes('Disagreed'));
  });

  test('adjust-weight flows into evidenceBasis and raises action priority', () => {
    const target = reflection.insights.find((i) => i.type === 'drain-month');
    const ch = applyChallenge({}, target.id, 'adjust-weight', { weight: 2.5 }).challenges;
    const reshaped = generatePlan({ entries: personalEntries, insights: reflection.insights, challenges: ch, effortLimitHoursPerWeek: 10, nextYear: 2025 });
    const basis = reshaped.evidenceBasis.find((b) => b.insightId === target.id);
    assert.ok(basis);
    assert.equal(basis.weight, 2.5);
    assert.equal(basis.status, 'weight-adjusted');
    assert.ok(reshaped.meta.challengedInsightIds.includes(target.id));
  });

  test('falls back to cautious defaults when every insight is disagreed or none exist', () => {
    let challenges = {};
    for (const ins of reflection.insights) {
      challenges = applyChallenge(challenges, ins.id, 'disagree').challenges;
    }
    const fallback = generatePlan({ entries: personalEntries, insights: reflection.insights, challenges, effortLimitHoursPerWeek: 6, nextYear: 2025 });
    assert.equal(fallback.evidenceBasis.length, 0);
    assert.equal(fallback.excluded.length, reflection.insights.length);
    for (const bucket of ['keep', 'stop', 'start', 'experiments']) {
      assert.ok(fallback.buckets[bucket].length >= 1);
      assert.equal(fallback.buckets[bucket][0].sourceInsightId, '');
    }
    assert.ok(fallback.totalPlannedHoursPerWeek <= 6);
  });
});

/* ----------------------------- 6. story-engine ----------------------------- */

suite('6. story-engine.js — strict privacy redaction and Redaction Audit', () => {
  const reflection = analyzeYear(personalEntries, { includePrivate: true });
  const privacy = { privateTags: ['private'], privateKeywords: [], privateIds: [] };
  const story = buildStory({ entries: personalEntries, insights: reflection.insights, privacy, year: 2024, title: 'My 2024' });

  test('strips all private entries and counts them in the Redaction Audit', () => {
    assert.equal(story.audit.privateEntriesRemoved, 4);
    assert.equal(story.audit.publicEntriesUsed, 14);
    assert.equal(story.audit.verified, true);
    assert.deepEqual(story.audit.leaks, []);
    assert.ok(story.audit.auditLabel.includes('Redaction Audit'));
    assert.ok(story.audit.auditLabel.includes('4 private entries removed'));
    assert.ok(story.markdown.includes('Redaction Audit'));
  });

  test('private IDs and private entry text never appear in Markdown or HTML', () => {
    const combined = `${story.markdown}\n${story.html}`.toLowerCase();
    for (const id of ['ev-004', 'ev-005', 'ev-010', 'ev-017']) {
      assert.ok(!combined.includes(id), `private ID ${id} must be absent`);
    }
    assert.ok(!combined.includes('therapy session'));
    assert.ok(!combined.includes('burnout crash'));
    assert.ok(!combined.includes('late-night crunch'));
    const priv = personalEntries.filter((e) => e.private);
    assert.equal(priv.length, 4);
  });

  test('HTML card is escaped and contains no raw script tags', () => {
    assert.ok(story.html.includes('class="yl-story"'));
    assert.ok(!/<script/i.test(story.html));
    const evilEntries = ingestRows([
      { date: '2024-02-02', text: '<img src=x onerror=alert(1)> public win', category: 'work', tags: [] },
      { date: '2024-03-02', text: 'Private secret', category: 'health', private: true },
    ]).entries;
    const evilStory = buildStory({
      entries: evilEntries,
      insights: analyzeYear(evilEntries).insights,
      year: 2024,
      title: 'A & B "quoted"',
    });
    assert.ok(!/<img/i.test(evilStory.html), 'raw img tag never emitted');
    assert.ok(!/<script/i.test(evilStory.html), 'raw script tag never emitted');
    assert.ok(!/<[^>]*onerror/i.test(evilStory.html), 'no live onerror attribute');
    assert.ok(!/<img/i.test(evilStory.markdown), 'markdown has no raw img tag');
    assert.ok(!evilStory.html.includes('img src=x onerror=alert(1)>'), 'angle brackets stripped from hostile text');
    assert.ok(evilStory.html.includes('img src=x onerror=alert(1)'), 'hostile text appears only as sanitized text');
    assert.ok(evilStory.html.includes('A &amp; B &quot;quoted&quot;'), 'HTML entities escape title text');
  });

  test('private keywords remove matching entries and redact inline mentions', () => {
    const entries = ingestRows([
      { date: '2024-01-10', text: 'Talked about therapy techniques with a friend, felt hopeful.', category: 'health', tags: [] },
      { date: '2024-02-10', text: 'Shipped a project, proud.', category: 'work', tags: [] },
      { date: '2024-03-10', text: 'Therapy notes stayed private.', category: 'health', private: true },
    ]).entries;
    const privacy = { privateTags: ['private'], privateKeywords: ['therapy'], privateIds: [] };
    const insights = analyzeYear(entries).insights;
    const kwStory = buildStory({ entries, insights, privacy, year: 2024 });
    // Any entry mentioning a private keyword is treated as private and removed.
    assert.equal(kwStory.audit.privateEntriesRemoved, 2);
    assert.equal(kwStory.audit.publicEntriesUsed, 1);
    assert.ok(!/therapy/i.test(kwStory.markdown), 'markdown must not contain private keyword');
    assert.ok(!/therapy/i.test(kwStory.html), 'html must not contain private keyword');
    assert.equal(kwStory.audit.verified, true);

    // Inline keyword redaction: shareable plan text is scrubbed and counted.
    const plan = {
      title: 'Therapy-informed plan',
      effortLimitHoursPerWeek: 5,
      totalPlannedHoursPerWeek: 1,
      buckets: {
        keep: [{ title: 'Keep therapy journaling', rationale: 'Therapy helps.', effortHoursPerWeek: 1, confidence: 'Moderate', evidenceIds: [] }],
        stop: [], start: [], experiments: [],
      },
    };
    const inlineStory = buildStory({ entries, insights, privacy, plan, year: 2024 });
    assert.ok(inlineStory.audit.redactedMentions >= 1);
    assert.ok(!/therapy/i.test(inlineStory.markdown), 'markdown must not contain private keyword');
    assert.ok(!/therapy/i.test(inlineStory.html), 'html must not contain private keyword');
    assert.ok(inlineStory.markdown.includes('[REDACTED]'));
    assert.equal(inlineStory.audit.verified, true);
  });

  test('excludes insights whose evidence includes private entries', () => {
    // The drain-month insight cites ev-010 (private), so it must not appear in the shareable story.
    assert.ok(story.markdown.includes('Peak month'));
    assert.ok(!story.markdown.includes('Most draining month'));
    assert.ok(story.audit.excludedInsights >= 1);
  });

  test('verifyStoryPrivacy reports leaks when private data is present', () => {
    const check = verifyStoryPrivacy(
      { markdown: 'Leaked ev-002 here', html: '<p>Contains secret keyword</p>' },
      [{ id: 'ev-002', text: 'Totally private details here' }],
      { privateTags: [], privateKeywords: ['secret'], privateIds: [] }
    );
    assert.equal(check.safe, false);
    assert.ok(check.leaks.length >= 2);
    const cleanCheck = verifyStoryPrivacy({ markdown: 'Safe public story', html: '<p>Safe</p>' }, [{ id: 'ev-002', text: 'Totally private details here' }], { privateKeywords: ['secret'] });
    assert.equal(cleanCheck.safe, true);
    assert.deepEqual(cleanCheck.leaks, []);
  });
});

/* --------------------------------- 7. ai.js -------------------------------- */

suite('7. ai.js — offline fallback and memory-only key handling', () => {
  test('offline askQuestion works without any key', async () => {
    clearApiKey();
    if (process.env && process.env.TEST_AI_KEY) clearApiKey();
    const ans = await askQuestion('Which months drained me most, and why?', { entries: personalEntries });
    assert.equal(ans.mode, 'offline');
    assert.equal(ans.aiUsed, false);
    assert.equal(ans.intent, 'drain-months');
    assert.match(ans.answer, /June/);
    assert.equal(ans.fallbackReason, null);
  });

  test('setApiKey stores key only in memory, masks it, and never touches storage', () => {
    const origLocal = globalThis.localStorage;
    const origSession = globalThis.sessionStorage;
    const localCalls = [];
    const sessionCalls = [];
    globalThis.localStorage = { setItem: (k, v) => localCalls.push([k, v]), getItem: () => null, removeItem: () => {} };
    globalThis.sessionStorage = { setItem: (k, v) => sessionCalls.push([k, v]), getItem: () => null, removeItem: () => {} };
    try {
      clearApiKey();
      assert.equal(hasApiKey(), false);
      const res = setApiKey('demo-key-ABCDEFGH12345678');
      assert.equal(res.ok, true);
      assert.equal(hasApiKey(), true);
      const masked = getMaskedApiKey();
      assert.equal(masked, '••••5678');
      assert.ok(!masked.includes('ABCDEFGH'));
      const status = getAIStatus();
      assert.equal(status.keyConfigured, true);
      assert.equal(status.memoryOnly, true);
      assert.equal(status.mode, 'hybrid');
      assert.equal(localCalls.length, 0, 'must not write to localStorage');
      assert.equal(sessionCalls.length, 0, 'must not write to sessionStorage');
      clearApiKey();
      assert.equal(hasApiKey(), false);
      assert.equal(getAIStatus().mode, 'offline');
      assert.equal(getMaskedApiKey(), '');
    } finally {
      clearApiKey();
      if (origLocal === undefined) delete globalThis.localStorage; else globalThis.localStorage = origLocal;
      if (origSession === undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage = origSession;
    }
  });

  test('rejects empty/short keys and never prints full key in status', () => {
    clearApiKey();
    assert.equal(setApiKey('').ok, false);
    assert.equal(setApiKey('abc').ok, false);
    assert.equal(hasApiKey(), false);
    const digest = buildEvidenceDigest(personalEntries, { includePrivate: false });
    assert.ok(!digest.includes('ev-004'), 'private entries excluded from Gemini digest by default');
    assert.ok(digest.includes('ev-001'));
  });
});

/* ------------------------------- 8. storage ------------------------------- */

suite('8. storage.js — normalization, JSON import/export, secret blocking', () => {
  test('isForbiddenKey detects secret-like names', () => {
    for (const key of ['apiKey', 'api_key', 'geminiKey', 'gemini_key', 'secret', 'token', 'password']) {
      assert.equal(isForbiddenKey(key), true, `${key} should be forbidden`);
    }
    assert.equal(isForbiddenKey('entries'), false);
    assert.equal(isForbiddenKey('privacyKeywords'), false);
  });

  test('stripSecrets recursively removes secret keys without mutating input', () => {
    const input = { apiKey: 'AIza-1', nested: { geminiKey: 'AIza-2', token: 'tok', keep: 'yes' }, list: [{ secret: 'x', ok: 1 }] };
    const out = stripSecrets(input);
    assert.equal(out.apiKey, undefined);
    assert.equal(out.nested.geminiKey, undefined);
    assert.equal(out.nested.token, undefined);
    assert.equal(out.nested.keep, 'yes');
    assert.deepEqual(out.list, [{ ok: 1 }]);
    assert.equal(input.nested.geminiKey, 'AIza-2', 'input untouched');
  });

  test('normalizeWorkspace fills safe defaults', () => {
    const empty = normalizeWorkspace(null);
    assert.deepEqual(empty.entries, []);
    assert.deepEqual(empty.privacy.privateTags, ['private']);
    const normalized = normalizeWorkspace({ entries: [{ id: 'ev-001', text: 'hi' }], privacy: { privateTags: ['private', 'secret'], privateKeywords: 'nope', privateIds: ['ev-009'] } });
    assert.equal(normalized.entries.length, 1);
    assert.deepEqual(normalized.privacy.privateTags, ['private', 'secret']);
    assert.deepEqual(normalized.privacy.privateKeywords, []);
    assert.deepEqual(normalized.privacy.privateIds, ['ev-009']);
  });

  test('export/import JSON round-trips entries and strips API key fields', () => {
    const ws = createEmptyWorkspace();
    ws.entries = personalEntries.slice(0, 3);
    ws.privacy = { privateTags: ['private'], privateKeywords: ['therapy'], privateIds: [] };
    ws.apiKey = 'TEST_SHOULD_NOT_EXPORT_KEY_12345';
    const json = exportWorkspaceJSON(ws);
    assert.ok(!json.includes('TEST_SHOULD_NOT_EXPORT'));
    assert.ok(!json.includes('apiKey'));
    const imported = importWorkspaceJSON(json);
    assert.equal(imported.ok, true);
    assert.equal(imported.workspace.entries.length, 3);
    assert.equal(imported.workspace.entries[0].id, 'ev-001');
    assert.deepEqual(imported.workspace.privacy.privateKeywords, ['therapy']);
    const bad = importWorkspaceJSON('{broken');
    assert.equal(bad.ok, false);
    assert.ok(bad.error);
  });

  test('saveWorkspace/loadWorkspace use storage without persisting secrets', () => {
    const storage = makeMemoryStorage();
    const ws = createEmptyWorkspace();
    ws.entries = personalEntries.slice(0, 2);
    ws.plan = { title: 'Plan', buckets: { keep: [], stop: [], start: [], experiments: [] } };
    ws.geminiKey = 'AIzaNOPE_NEVER_STORE';
    const saved = saveWorkspace(ws, storage);
    assert.equal(saved.ok, true);
    const rawStored = storage.map.get('yearlens.workspace.v1');
    assert.ok(rawStored.includes('ev-001'));
    assert.ok(!rawStored.includes('AIzaNOPE_NEVER_STORE'));
    assert.ok(!rawStored.includes('geminiKey'));
    const loaded = loadWorkspace(storage);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.workspace.entries.length, 2);
    assert.equal(loaded.workspace.plan.title, 'Plan');
    assert.equal(clearWorkspace(storage), true);
    assert.equal(storage.map.has('yearlens.workspace.v1'), false);
    const emptyLoad = loadWorkspace(storage);
    assert.equal(emptyLoad.ok, true);
    assert.equal(emptyLoad.workspace.entries.length, 0);
  });
});

/* ------------------------------- 9. ui-events ------------------------------- */

suite('9. ui-events.js — debounce, upload validation, element cache', () => {
  test('debounce collapses rapid calls and supports cancel', async () => {
    const calls = [];
    const debounced = debounce((v) => calls.push(v), 25);
    debounced('a');
    debounced('b');
    debounced('c');
    await sleep(60);
    assert.deepEqual(calls, ['c']);
    debounced('d');
    debounced.cancel();
    await sleep(60);
    assert.deepEqual(calls, ['c']);
  });

  test('validateUploadFile accepts allowed extensions and rejects bad types/sizes', () => {
    for (const name of ['data.csv', 'data.tsv', 'data.json', 'notes.txt', 'notes.md']) {
      assert.deepEqual(validateUploadFile({ name, size: 100 }), { ok: true, error: '' }, `${name} accepted`);
    }
    assert.equal(validateUploadFile({ name: 'payload.exe', size: 10 }).ok, false);
    assert.equal(validateUploadFile({ name: 'noext', size: 10 }).ok, false);
    const tooBig = validateUploadFile({ name: 'big.json', size: INGESTION.MAX_FILE_BYTES + 1 });
    assert.equal(tooBig.ok, false);
    assert.match(tooBig.error, /too large/i);
    assert.equal(validateUploadFile(null).ok, false);
  });

  test('cacheElements exposes all expected keys and is safe without a DOM', () => {
    const cached = cacheElements();
    for (const key of ['importText', 'entriesList', 'qaForm', 'challengeList', 'btnGeneratePlan', 'storyPreview', 'apiKeyDialog']) {
      assert.ok(key in cached, `cache has ${key}`);
      assert.equal(cached[key], null);
    }
    assert.equal(Object.keys(ELEMENT_IDS).length >= 50, true);
    assert.equal(ELEMENT_IDS.planGuardrails, 'plan-guardrails');
  });

  test('debounce preserves latest arguments', async () => {
    let latest = '';
    const fn = debounce((a, b) => { latest = `${a}:${b}`; }, 15);
    fn('x', 1);
    fn('y', 2);
    await sleep(40);
    assert.equal(latest, 'y:2');
  });
});

/* ---------------------------- 10. end-to-end pipeline ---------------------------- */

suite('10. End-to-end pipeline — demo → reflect → challenge → plan → story', () => {
  test('runs the full connected workflow with privacy and reshape intact', () => {
    // 1. Demo load
    const rows = DEMO_DATASETS.personal.rows();
    const ingested = ingestRows(rows, { defaultYear: 2024, format: 'json' });
    assert.equal(ingested.entries.length, 18);
    assert.equal(ingested.entries[0].id, 'ev-001');
    const entries = ingested.entries;

    // 2. Reflect
    const reflection = analyzeYear(entries, { includePrivate: true });
    assert.ok(reflection.insights.length >= 4);
    const target = reflection.insights.find((i) => i.type === 'abandoned-goal') || reflection.insights[0];
    assert.ok(target);

    // 3. Challenge: disagree with one insight, add context to another, adjust weight on a third.
    let challenges = {};
    challenges = applyChallenge(challenges, target.id, 'disagree').challenges;
    const second = reflection.insights.find((i) => i.id !== target.id);
    challenges = applyChallenge(challenges, second.id, 'add-context', { context: 'Context from the user for the plan.' }).challenges;
    const third = reflection.insights.find((i) => i.id !== target.id && i.id !== second.id);
    if (third) challenges = applyChallenge(challenges, third.id, 'adjust-weight', { weight: 1.5 }).challenges;
    const resolved = resolveInsights(reflection.insights, challenges);
    const synthesis = buildSynthesis(resolved);
    assert.ok(synthesis.disputed.some((i) => i.id === target.id));
    assert.ok(synthesis.contextAdded.some((i) => i.id === second.id));

    // 4. Plan regeneration reflects the reshape
    const plan = generatePlan({ entries, insights: reflection.insights, challenges, effortLimitHoursPerWeek: 8, nextYear: 2025 });
    assert.ok(plan.excluded.some((e) => e.insightId === target.id));
    assert.ok(!plan.evidenceBasis.some((b) => b.insightId === target.id));
    assert.ok(plan.totalPlannedHoursPerWeek <= 8);
    for (const q of ['Q1', 'Q2', 'Q3', 'Q4']) assert.ok(plan.quarters[q].length >= 1);
    for (const b of ['keep', 'stop', 'start', 'experiments']) assert.ok(Array.isArray(plan.buckets[b]));

    // 5. Privacy-safe shareable story
    const story = buildStory({
      entries, insights: reflection.insights, challenges, plan,
      privacy: { privateTags: ['private'], privateKeywords: [], privateIds: [] },
      title: 'My 2024 Year in Review', narrative: 'An honest look back.', year: 2024,
    });
    assert.equal(story.audit.privateEntriesRemoved, 4);
    assert.equal(story.audit.verified, true);
    assert.deepEqual(story.audit.leaks, []);
    assert.ok(story.markdown.includes('My 2024 Year in Review'));
    assert.ok(story.markdown.includes('Looking Ahead'));
    assert.ok(story.html.includes('yl-story'));
    const combined = `${story.markdown}\n${story.html}`.toLowerCase();
    for (const priv of entries.filter((e) => e.private)) {
      assert.ok(!combined.includes(priv.id), `private ${priv.id} not leaked`);
    }
    assert.ok(!combined.includes('therapy session'));
    assert.ok(!combined.includes('burnout crash'));

    // 6. Offline Q&A remains evidence-cited at the end of the pipeline
    const answer = answerQuestion('Which months drained me most, and why?', { entries, insights: reflection.insights, reflection, challenges, plan });
    assert.equal(answer.intent, 'drain-months');
    assert.ok(answer.evidenceIds.length > 0);
    assert.ok(answer.answer.length > 40);
  });

  test('team demo dataset also completes ingest → reflect → plan', () => {
    const rows = DEMO_DATASETS.team.rows();
    const ingested = ingestRows(rows, { defaultYear: 2024, format: 'json' });
    assert.equal(ingested.entries.length, 12);
    assert.ok(ingested.thinEvidence.missingMonths.length >= 1, 'team demo has gaps (e.g., April)');
    const reflection = analyzeYear(ingested.entries, { includePrivate: true });
    assert.ok(reflection.insights.length >= 3);
    const plan = generatePlan({ entries: ingested.entries, insights: reflection.insights, effortLimitHoursPerWeek: 5, nextYear: 2025 });
    assert.ok(plan.totalPlannedHoursPerWeek <= 5);
    assert.ok(plan.buckets.keep.length >= 1 && plan.buckets.start.length >= 1);
  });
});

/* ---------------------------------- run ---------------------------------- */

let passed = 0;
let failed = 0;
/** @type {Array<{ suite: string, test: string, error: string }>} */
const failures = [];

for (const suiteDef of suites) {
  console.log(`\n▸ ${suiteDef.name}`);
  for (const t of suiteDef.tests) {
    try {
      await t.fn();
      passed += 1;
      console.log(`  ✓ ${t.name}`);
    } catch (err) {
      failed += 1;
      const message = err instanceof Error ? err.message : String(err);
      failures.push({ suite: suiteDef.name, test: t.name, error: message });
      console.log(`  ✗ ${t.name}`);
      console.log(`      ${message.split('\n').join('\n      ')}`);
    }
  }
}

console.log('\n' + '─'.repeat(64));
if (failures.length > 0) {
  console.log(`✗ FAIL — ${passed} passed, ${failed} failed, ${suites.length} suites`);
  for (const f of failures) console.log(`  - [${f.suite}] ${f.test}: ${f.error.split('\n')[0]}`);
  process.exitCode = 1;
} else {
  console.log(`✓ PASS — ${passed} passed, 0 failed across ${suites.length} suites`);
}
