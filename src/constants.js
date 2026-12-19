/**
 * @file YearLens Studio constants: categories, lexicons, demo datasets, prompt templates.
 * Pure ES2022 module with zero dependencies. All exported objects are frozen.
 */

/** @typedef {'work'|'health'|'learning'|'relationships'|'finance'|'creative'|'personal'|'other'} CategoryKey */

/**
 * Canonical category definitions.
 * @readonly
 * @type {Readonly<Record<CategoryKey, { label: string, color: string, keywords: readonly string[] }>>}
 */
export const CATEGORIES = Object.freeze({
  work: { label: 'Work & Career', color: '#4f8cff', keywords: ['work', 'job', 'project', 'client', 'meeting', 'deadline', 'launch', 'sprint', 'review', 'promotion', 'manager', 'team'] },
  health: { label: 'Health & Energy', color: '#2ecc71', keywords: ['health', 'sleep', 'run', 'gym', 'workout', 'exercise', 'doctor', 'therapy', 'rest', 'burnout', 'sick', 'energy', 'walk'] },
  learning: { label: 'Learning & Growth', color: '#9b59b6', keywords: ['learn', 'course', 'study', 'book', 'read', 'tutorial', 'workshop', 'practice', 'skill', 'certification', 'mentor'] },
  relationships: { label: 'Relationships', color: '#e91e63', keywords: ['family', 'friend', 'partner', 'team', 'mentor', 'mentee', 'community', 'call', 'dinner', 'together', 'support'] },
  finance: { label: 'Money & Finance', color: '#f1c40f', keywords: ['budget', 'expense', 'spend', 'cost', 'invest', 'savings', 'salary', 'invoice', 'subscription', 'refund', 'rent'] },
  creative: { label: 'Creative & Side Projects', color: '#ff7043', keywords: ['write', 'writing', 'design', 'music', 'art', 'video', 'podcast', 'blog', 'draw', 'paint', 'prototype', 'build'] },
  personal: { label: 'Personal & Home', color: '#00bcd4', keywords: ['home', 'move', 'trip', 'travel', 'hobby', 'chore', 'organize', 'routine', 'morning', 'evening', 'journal'] },
  other: { label: 'Other', color: '#90a4ae', keywords: [] },
});

/**
 * All category keys in display order.
 * @type {readonly CategoryKey[]}
 */
export const CATEGORY_KEYS = Object.freeze(Object.keys(CATEGORIES));

/**
 * Calendar month labels (1-based index mapped to 0-based array).
 * @type {readonly string[]}
 */
export const MONTHS = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]);

/**
 * Short month labels.
 * @type {readonly string[]}
 */
export const MONTHS_SHORT = Object.freeze([
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]);

/**
 * Month-name-to-index lookup (1-based).
 * @type {Readonly<Record<string, number>>}
 */
export const MONTH_INDEX = Object.freeze(
  MONTHS.reduce((acc, name, i) => {
    acc[name.toLowerCase()] = i + 1;
    acc[MONTHS_SHORT[i].toLowerCase()] = i + 1;
    return acc;
  }, /** @type {Record<string, number>} */ ({}))
);

/** Positive sentiment / energy words. @type {readonly string[]} */
export const POSITIVE_WORDS = Object.freeze([
  'happy', 'great', 'proud', 'excited', 'energized', 'grateful', 'joy', 'joyful', 'calm', 'peaceful',
  'accomplished', 'productive', 'focused', 'motivated', 'inspired', 'confident', 'hopeful', 'relaxed',
  'fun', 'love', 'loved', 'win', 'won', 'success', 'succeeded', 'shipped', 'launched', 'breakthrough',
  'refreshed', 'strong', 'thriving', 'delighted', 'satisfied', 'meaningful', 'connected', 'supported',
]);

/** Negative sentiment / drain words. @type {readonly string[]} */
export const NEGATIVE_WORDS = Object.freeze([
  'sad', 'angry', 'frustrated', 'frustrating', 'anxious', 'anxiety', 'stressed', 'stress', 'burnout',
  'burned out', 'exhausted', 'exhausting', 'drained', 'draining', 'tired', 'overwhelmed', 'stuck',
  'blocked', 'failed', 'failure', 'disappointed', 'lonely', 'guilty', 'worried', 'panic', 'hate',
  'hated', 'miserable', 'confused', 'hopeless', 'resentful', 'bored', 'unmotivated', 'sick', 'crashed',
  'regret', 'regretted', 'struggled', 'struggling', 'difficult', 'hard', 'painful', 'upset', 'meh',
]);

/** High-energy indicators. @type {readonly string[]} */
export const HIGH_ENERGY_WORDS = Object.freeze([
  'energized', 'excited', 'motivated', 'inspired', 'productive', 'focused', 'thriving', 'strong',
  'flow', 'momentum', 'push', 'intense', 'sprint', 'all-nighter', 'hustle', 'driven', 'active',
]);

/** Low-energy indicators. @type {readonly string[]} */
export const LOW_ENERGY_WORDS = Object.freeze([
  'tired', 'exhausted', 'drained', 'burnout', 'burned out', 'sluggish', 'low', 'rest', 'rested',
  'recovered', 'slowed', 'quiet', 'lazy', 'unmotivated', 'crashed', 'sick', 'heavy', 'foggy',
]);

/** Goal-start indicators. @type {readonly string[]} */
export const GOAL_START_WORDS = Object.freeze([
  'started', 'begin', 'began', 'launch', 'launched', 'kicked off', 'committed', 'decided', 'trying',
  'took up', 'enrolled', 'joined', 'plan to', 'goal', 'resolution', 'intention',
]);

/** Goal-abandon indicators. @type {readonly string[]} */
export const GOAL_ABANDON_WORDS = Object.freeze([
  'quit', 'stopped', 'gave up', 'abandoned', 'dropped', 'skipped', 'paused', 'lapsed', 'forgot',
  'fell off', 'canceled', 'cancelled', 'missed', 'never finished', 'didn\'t finish', 'unfinished',
]);

/** Turning-point indicators. @type {readonly string[]} */
export const TURNING_POINT_WORDS = Object.freeze([
  'turning point', 'pivot', 'pivoted', 'changed', 'breakthrough', 'decided', 'realized', 'realised',
  'finally', 'milestone', 'first time', 'started', 'left', 'joined', 'launched', 'shipped', 'moved',
  'switched', 'quit', 'promotion', 'graduated', 'award', 'won', 'breakup', 'diagnosis',
]);

/** Insight confidence thresholds. */
export const CONFIDENCE = Object.freeze({
  STRONG: { label: 'Strong', minEvidence: 3, minEntries: 3, minScore: 0.65 },
  MODERATE: { label: 'Moderate', minEvidence: 2, minEntries: 2, minScore: 0.35 },
  THIN: { label: 'Thin Evidence', minEvidence: 0, minEntries: 0, minScore: 0 },
});

/** Privacy defaults and redaction markers. */
export const PRIVACY = Object.freeze({
  REDACTED_LABEL: '[REDACTED — PRIVATE]',
  DEFAULT_TAG: 'private',
  /** Keywords that always suggest sensitivity (never auto-marked, but surfaced as hints). */
  SENSITIVE_HINTS: Object.freeze([
    'therapy', 'medical', 'diagnosis', 'salary', 'debt', 'divorce', 'breakup', 'health', 'medication',
    'password', 'address', 'phone', 'email', 'ssn', 'confidential',
  ]),
});

/** Planner preset limits. */
export const PLANNER_LIMITS = Object.freeze({
  MAX_ACTIVE_INITIATIVES: 5,
  DEFAULT_EFFORT_LIMIT_HOURS_PER_WEEK: 10,
  QUARTERS: Object.freeze(['Q1', 'Q2', 'Q3', 'Q4']),
  BUCKETS: Object.freeze(['keep', 'stop', 'start', 'experiments']),
});

/** Thin-evidence thresholds. */
export const THIN_EVIDENCE = Object.freeze({
  MIN_ENTRIES_PER_MONTH: 2,
  MIN_ENTRIES_PER_CATEGORY: 2,
  MIN_ENTRIES_PER_YEAR: 4,
  LOW_COVERAGE_MONTHS_RATIO: 0.5,
});

/** Gemini API settings (memory-only key). */
export const GEMINI = Object.freeze({
  ENDPOINT: 'https://generativelanguage.googleapis.com/v1beta/models',
  DEFAULT_MODEL: 'gemini-2.0-flash',
  TIMEOUT_MS: 20000,
  MAX_OUTPUT_TOKENS: 1024,
});

/** Supported upload extensions and size limit. */
export const INGESTION = Object.freeze({
  MAX_FILE_BYTES: 512 * 1024,
  ACCEPTED_EXTENSIONS: Object.freeze(['.csv', '.tsv', '.json', '.txt', '.md']),
  MAX_ENTRIES: 2000,
});

/**
 * Prompt templates. Functions return plain strings; never interpolate raw HTML.
 */
export const PROMPTS = Object.freeze({
  /**
   * Build the system instruction for Gemini.
   * @returns {string} System prompt.
   */
  system() {
    return [
      'You are YearLens, an honest and empathetic year-in-review analyst.',
      'Ground every claim in the supplied evidence IDs and dates.',
      'Never invent entries. If evidence is thin, say so explicitly.',
      'Respect privacy: never repeat content flagged private unless explicitly asked in a private context.',
      'Return concise structured prose or JSON as requested. Do not output HTML.',
    ].join(' ');
  },
  /**
   * Build a Q&A prompt.
   * @param {string} question User question.
   * @param {string} evidenceDigest Pre-sanitized evidence summary.
   * @returns {string} Prompt text.
   */
  qa(question, evidenceDigest) {
    return [
      'Answer the user question using ONLY the evidence digest below.',
      'Cite evidence IDs like [ev-001] and dates. Admit thin evidence when present.',
      '',
      `QUESTION: ${question}`,
      '',
      'EVIDENCE DIGEST:',
      evidenceDigest,
    ].join('\n');
  },
  /**
   * Build a synthesis prompt for reflection insights.
   * @param {string} evidenceDigest Pre-sanitized evidence summary.
   * @returns {string} Prompt text.
   */
  reflection(evidenceDigest) {
    return [
      'Summarize recurring patterns, peak and drain periods, turning points, and blind spots.',
      'Every bullet must cite evidence IDs. Flag any thin-evidence conclusions.',
      '',
      'EVIDENCE DIGEST:',
      evidenceDigest,
    ].join('\n');
  },
  /**
   * Build a planner prompt.
   * @param {string} insightsDigest Pre-sanitized insights summary.
   * @returns {string} Prompt text.
   */
  planner(insightsDigest) {
    return [
      'Create a realistic next-year plan in Keep / Stop / Start / Experiments buckets.',
      'Include Q1-Q4 milestones and an explicit weekly effort limit. Keep it humane and specific.',
      '',
      'INSIGHTS:',
      insightsDigest,
    ].join('\n');
  },
  /**
   * Build a story rewrite prompt from already privacy-filtered content.
   * @param {string} publicStory Privacy-filtered story summary.
   * @returns {string} Prompt text.
   */
  story(publicStory) {
    return [
      'Rewrite this privacy-filtered year-in-review into a warm, concise shareable story.',
      'Do not add facts not present in the input. Keep Markdown formatting.',
      '',
      'STORY:',
      publicStory,
    ].join('\n');
  },
});

/**
 * Demo dataset: a personal year with realistic messiness, gaps, and private entries.
 * @returns {Array<Record<string, string|number|boolean|string[]>>} Raw rows.
 */
export function personalDemoRows() {
  return [
    { date: '2024-01-08', text: 'Started a morning running habit, felt energized and proud. Ran 5k.', category: 'health', hours: 3, amount: 0, tags: ['habit'] },
    { date: '2024-01-20', text: 'Kicked off a side project writing a newsletter. Excited but nervous.', category: 'creative', hours: 6, amount: 25, tags: ['side-project'] },
    { date: '2024-02-03', text: 'Work sprint intense, shipped onboarding redesign. Team thrilled.', category: 'work', hours: 45, amount: 0, tags: ['launch'] },
    { date: '2024-02-14', text: 'Felt drained and anxious after late-night crunch. Skipped running.', category: 'work', hours: 52, amount: 0, tags: ['crunch'], private: true },
    { date: '2024-03-05', text: 'Therapy session helped me realize I over-index on work praise.', category: 'health', hours: 1, amount: 120, tags: ['therapy'], private: true },
    { date: '2024-03-22', text: 'Newsletter issue 2 shipped, 40 subscribers. Grateful and motivated.', category: 'creative', hours: 5, amount: 0, tags: ['writing'] },
    { date: '2024-04-10', text: 'Started budgeting; cut subscriptions. Saved $180 this month.', category: 'finance', hours: 2, amount: 180, tags: ['budget'] },
    { date: '2024-05-18', text: 'Weekend trip with family, relaxed and happy. No laptop.', category: 'relationships', hours: 12, amount: 420, tags: ['family', 'travel'] },
    { date: '2024-06-07', text: 'Quit newsletter after 4 issues. Felt disappointed but relieved.', category: 'creative', hours: 2, amount: 0, tags: ['abandoned'] },
    { date: '2024-06-25', text: 'Burnout crash. Exhausted, took a week off work to rest.', category: 'health', hours: 0, amount: 0, tags: ['burnout'], private: true },
    { date: '2024-07-15', text: 'Started a Python course. Learning feels fun again.', category: 'learning', hours: 8, amount: 60, tags: ['course'] },
    { date: '2024-08-09', text: 'Shipped analytics dashboard at work. Proud of the team.', category: 'work', hours: 42, amount: 0, tags: ['launch'] },
    { date: '2024-08-28', text: 'Missed two course weeks. Unmotivated and tired.', category: 'learning', hours: 1, amount: 0, tags: ['lapse'] },
    { date: '2024-09-12', text: 'Started mentoring a junior colleague. Meaningful and energizing.', category: 'relationships', hours: 4, amount: 0, tags: ['mentor'] },
    { date: '2024-10-04', text: 'Finished Python course capstone. Breakthrough in confidence.', category: 'learning', hours: 14, amount: 0, tags: ['milestone'] },
    { date: '2024-10-26', text: 'Long stretch of overtime again. Stressed and foggy.', category: 'work', hours: 55, amount: 0, tags: ['overtime'] },
    { date: '2024-11-11', text: 'Started therapy again weekly. Calm and hopeful.', category: 'health', hours: 1, amount: 140, tags: ['therapy'], private: true },
    { date: '2024-12-06', text: 'Year-end review: proud of mentoring and learning, tired from work peaks.', category: 'work', hours: 38, amount: 0, tags: ['reflection'] },
  ];
}

/**
 * Demo dataset: a team year (mixed CSV-style rows as objects).
 * @returns {Array<Record<string, string|number|boolean|string[]>>} Raw rows.
 */
export function teamDemoRows() {
  return [
    { date: '2024-01-15', text: 'Team kickoff, set Q1 goals. Aligned and motivated.', category: 'work', hours: 20, amount: 0, tags: ['planning'] },
    { date: '2024-02-09', text: 'Prototype shipped to 3 beta users. Excited, great feedback.', category: 'creative', hours: 80, amount: 0, tags: ['prototype'] },
    { date: '2024-03-01', text: 'Sprint crunch, missed deadline by a week. Frustrated.', category: 'work', hours: 140, amount: 0, tags: ['crunch'] },
    { date: '2024-03-28', text: 'Retro: realized scope creep drained team morale.', category: 'work', hours: 6, amount: 0, tags: ['retro'], private: true },
    { date: '2024-05-20', text: 'Hired two engineers. Relieved and hopeful about capacity.', category: 'relationships', hours: 18, amount: 0, tags: ['hiring'] },
    { date: '2024-06-14', text: 'Launched v1.0 publicly. Proud team win, positive press.', category: 'work', hours: 90, amount: 0, tags: ['launch'] },
    { date: '2024-07-22', text: 'Team offsite, reconnected and clarified strategy. Energized.', category: 'relationships', hours: 24, amount: 3200, tags: ['offsite'] },
    { date: '2024-08-30', text: 'Stopped weekly status meeting. Saved 6 hours and reduced fatigue.', category: 'work', hours: 0, amount: 0, tags: ['process'] },
    { date: '2024-09-18', text: 'Customer churn spike. Anxious, long incident reviews.', category: 'work', hours: 110, amount: 0, tags: ['incident'] },
    { date: '2024-10-10', text: 'Started pair-programming rotation. Learning velocity up.', category: 'learning', hours: 30, amount: 0, tags: ['practice'] },
    { date: '2024-11-05', text: 'Q4 planning: committed to 3 initiatives max, dropped 2 old ones.', category: 'work', hours: 12, amount: 0, tags: ['planning', 'abandoned'] },
    { date: '2024-12-12', text: 'Year-end retro: proud of launch, tired from reactive work.', category: 'work', hours: 16, amount: 0, tags: ['retro'] },
  ];
}

/**
 * Demo dataset metadata.
 * @type {Readonly<Record<'personal'|'team', { label: string, description: string, rows: () => Array<Record<string, string|number|boolean|string[]>> }>>}
 */
export const DEMO_DATASETS = Object.freeze({
  personal: {
    label: 'Personal Year (2024)',
    description: 'A realistic individual year with running, work peaks, a side project started and quit, learning milestones, and private health entries.',
    rows: personalDemoRows,
  },
  team: {
    label: 'Team Year (2024)',
    description: 'A realistic product team year with launches, crunches, hiring, process changes, and a churn incident.',
    rows: teamDemoRows,
  },
});

/** Semantic version tag for stored workspace schema. */
export const WORKSPACE_VERSION = 1;
