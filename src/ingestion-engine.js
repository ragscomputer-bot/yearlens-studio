/**
 * @file Multi-source ingestion engine for YearLens Studio.
 * Parses CSV, TSV, JSON, Markdown, and freeform notes into normalized evidence
 * entries with stable IDs (`ev-001`…), date/month normalization, category and
 * sentiment/energy tagging, privacy flags, and thin-evidence gap detection.
 */

import {
  CATEGORIES,
  CATEGORY_KEYS,
  MONTHS,
  MONTHS_SHORT,
  MONTH_INDEX,
  POSITIVE_WORDS,
  NEGATIVE_WORDS,
  HIGH_ENERGY_WORDS,
  LOW_ENERGY_WORDS,
  GOAL_START_WORDS,
  GOAL_ABANDON_WORDS,
  THIN_EVIDENCE,
  INGESTION,
} from './constants.js';
import { sanitizeString, sanitizeNumber } from './security.js';

/**
 * @typedef {object} SentimentSignal
 * @property {number} score Polarity score in [-1, 1].
 * @property {'positive'|'negative'|'neutral'} polarity Polarity label.
 * @property {'high'|'low'|'medium'} energy Energy label.
 * @property {string[]} positiveHits Matched positive words.
 * @property {string[]} negativeHits Matched negative words.
 * @property {string[]} highEnergyHits Matched high-energy words.
 * @property {string[]} lowEnergyHits Matched low-energy words.
 */

/**
 * @typedef {object} EvidenceEntry
 * @property {string} id Evidence ID (`ev-001`).
 * @property {string|null} date ISO date (`YYYY-MM-DD`) or null.
 * @property {number} year Year, or 0 when unknown.
 * @property {number|null} month Month 1–12 or null.
 * @property {string} monthLabel e.g. `February 2024`.
 * @property {boolean} monthOnly True when only month precision was available.
 * @property {string} text Normalized entry text.
 * @property {string} category Canonical category key.
 * @property {string[]} tags Lowercased tags.
 * @property {number} hours Hours value (0 when absent).
 * @property {number} amount Monetary amount (0 when absent).
 * @property {boolean} private Explicit privacy flag from input.
 * @property {SentimentSignal} sentiment Sentiment/energy signal.
 * @property {string} source Source format (`csv`, `tsv`, `json`, `markdown`, `notes`).
 */

/**
 * @typedef {object} MonthGap
 * @property {number} month Month 1–12.
 * @property {string} label Short month label.
 * @property {number} count Entry count.
 * @property {'missing'|'thin'|'ok'} status Status.
 */

/**
 * @typedef {object} ThinEvidenceReport
 * @property {number} totalEntries Total entries analyzed.
 * @property {number} year Dominant year or 0.
 * @property {MonthGap[]} months Per-month coverage (1–12).
 * @property {Array<{ category: string, label: string, count: number, status: 'thin'|'ok' }>} categories Category coverage.
 * @property {number[]} thinMonths Months with >0 but below threshold.
 * @property {number[]} missingMonths Months with zero entries.
 * @property {string[]} thinCategories Categories below threshold.
 * @property {boolean} overallThin True when total entries are sparse.
 * @property {number} coverageRatio Fraction of months with adequate data.
 * @property {string[]} badges Human-readable badge labels.
 */

/**
 * @typedef {object} IngestResult
 * @property {string} format Detected or requested format.
 * @property {EvidenceEntry[]} entries Normalized entries with IDs.
 * @property {string[]} warnings Non-fatal parsing warnings.
 * @property {ThinEvidenceReport} thinEvidence Gap report.
 */

/**
 * Lowercase and collapse whitespace.
 * @param {unknown} value Any text.
 * @returns {string} Normalized text.
 */
function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Escape a literal for use inside a RegExp.
 * @param {string} str Literal string.
 * @returns {string} Escaped string.
 */
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Count lexicon matches in lowercased text.
 * @param {string} textLower Lowercased text.
 * @param {readonly string[]} words Lexicon.
 * @returns {string[]} Distinct matched words.
 */
function matchWords(textLower, words) {
  /** @type {string[]} */
  const hits = [];
  for (const word of words) {
    const w = word.toLowerCase();
    if (!w) continue;
    if (w.includes(' ') || w.includes('-')) {
      if (textLower.includes(w)) hits.push(word);
    } else {
      const re = new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i');
      if (re.test(textLower)) hits.push(word);
    }
  }
  return hits;
}

/**
 * Detect sentiment polarity and energy level from text.
 * @param {unknown} text Entry text.
 * @returns {SentimentSignal} Signal.
 */
export function detectSentiment(text) {
  const lower = normalizeText(text).toLowerCase();
  const positiveHits = matchWords(lower, POSITIVE_WORDS);
  const negativeHits = matchWords(lower, NEGATIVE_WORDS);
  const highEnergyHits = matchWords(lower, HIGH_ENERGY_WORDS);
  const lowEnergyHits = matchWords(lower, LOW_ENERGY_WORDS);

  const raw = positiveHits.length - negativeHits.length;
  const magnitude = Math.max(1, positiveHits.length + negativeHits.length);
  const score = Math.max(-1, Math.min(1, raw / magnitude));
  /** @type {'positive'|'negative'|'neutral'} */
  const polarity = raw > 0 ? 'positive' : raw < 0 ? 'negative' : 'neutral';

  const energyDelta = highEnergyHits.length - lowEnergyHits.length;
  /** @type {'high'|'low'|'medium'} */
  let energy = 'medium';
  if (energyDelta > 0) energy = 'high';
  else if (energyDelta < 0) energy = 'low';

  return { score, polarity, energy, positiveHits, negativeHits, highEnergyHits, lowEnergyHits };
}

/**
 * Normalize a date string or Date object into year/month/day parts.
 * Supports ISO (`YYYY-MM-DD`), `YYYY/MM/DD`, `YYYY-MM`, `Month D, YYYY`,
 * `D Month YYYY`, `MM/DD/YYYY`, `DD/MM/YYYY`, and bare month names.
 * @param {unknown} input Raw date value.
 * @param {number} [defaultYear=2024] Year used when input lacks one.
 * @returns {{ iso: string|null, year: number, month: number|null, day: number|null, monthOnly: boolean, valid: boolean }} Parsed date parts.
 */
export function normalizeDate(input, defaultYear = 2024) {
  const empty = { iso: null, year: 0, month: null, day: null, monthOnly: false, valid: false };
  if (input === null || input === undefined || input === '') return empty;

  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    const year = input.getUTCFullYear();
    const month = input.getUTCMonth() + 1;
    const day = input.getUTCDate();
    return buildDateParts(year, month, day, false);
  }

  const raw = String(input).trim();
  if (!raw) return empty;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) return buildDateParts(Number(m[1]), Number(m[2]), Number(m[3]), false);

  // YYYY-MM (month precision)
  m = raw.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m) return buildDateParts(Number(m[1]), Number(m[2]), 1, true);

  // Month D[,] YYYY  (e.g., "Feb 3 2024", "March 22, 2024")
  m = raw.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (m) {
    const month = MONTH_INDEX[m[1].toLowerCase()];
    if (month) return buildDateParts(Number(m[3]), month, Number(m[2]), false);
  }

  // D Month YYYY (e.g., "3 Feb 2024")
  m = raw.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/);
  if (m) {
    const month = MONTH_INDEX[m[2].toLowerCase()];
    if (month) return buildDateParts(Number(m[3]), month, Number(m[1]), false);
  }

  // MM/DD/YYYY or DD/MM/YYYY
  m = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let a = Number(m[1]);
    let b = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    // Prefer US MM/DD when unambiguous; swap when first part cannot be a month.
    if (a > 12 && b <= 12) {
      const tmp = a;
      a = b;
      b = tmp;
    }
    return buildDateParts(year, a, b, false);
  }

  // Bare month name or "Month YYYY"
  m = raw.match(/^([A-Za-z]{3,9})\.?(?:\s+(\d{4}))?$/);
  if (m) {
    const month = MONTH_INDEX[m[1].toLowerCase()];
    if (month) return buildDateParts(m[2] ? Number(m[2]) : Number(defaultYear), month, 1, true);
  }

  // Bare year-month name "2024 Mar"
  m = raw.match(/^(\d{4})\s+([A-Za-z]{3,9})\.?$/);
  if (m) {
    const month = MONTH_INDEX[m[2].toLowerCase()];
    if (month) return buildDateParts(Number(m[1]), month, 1, true);
  }

  return empty;
}

/**
 * Validate and construct normalized date parts.
 * @param {number} year Year.
 * @param {number} month Month 1–12.
 * @param {number} day Day 1–31.
 * @param {boolean} monthOnly Month precision flag.
 * @returns {{ iso: string|null, year: number, month: number|null, day: number|null, monthOnly: boolean, valid: boolean }} Parts.
 */
function buildDateParts(year, month, day, monthOnly) {
  if (!Number.isInteger(year) || year < 1970 || year > 2100) {
    return { iso: null, year: 0, month: null, day: null, monthOnly, valid: false };
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return { iso: null, year: 0, month: null, day: null, monthOnly, valid: false };
  }
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const safeDay = monthOnly ? 1 : Math.min(Math.max(1, Number(day) || 1), maxDay);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
  return { iso, year, month, day: safeDay, monthOnly, valid: true };
}

/**
 * Get a human month label for an entry.
 * @param {number|null} month Month 1–12.
 * @param {number} year Year.
 * @returns {string} Label.
 */
export function formatMonthLabel(month, year) {
  if (!month || month < 1 || month > 12) return 'Undated';
  const name = MONTHS[month - 1];
  return year ? `${name} ${year}` : name;
}

/**
 * Normalize tags from an array or comma/pipe-separated string.
 * @param {unknown} tags Raw tags.
 * @returns {string[]} Clean lowercase tags.
 */
export function normalizeTags(tags) {
  /** @type {string[]} */
  let list = [];
  if (Array.isArray(tags)) list = tags.map((t) => String(t));
  else if (typeof tags === 'string') list = tags.split(/[,;|]/);
  const seen = new Set();
  /** @type {string[]} */
  const out = [];
  for (const item of list) {
    const clean = sanitizeString(item, 40).toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.slice(0, 12);
}

/**
 * Parse a boolean-like privacy value.
 * @param {unknown} value Raw value.
 * @returns {boolean} Flag.
 */
function parseBool(value) {
  if (typeof value === 'boolean') return value;
  const s = String(value ?? '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1' || s === 'private';
}

/**
 * Resolve category from explicit value or keyword inference.
 * @param {unknown} explicit Explicit category.
 * @param {string} text Entry text.
 * @param {string[]} tags Tags.
 * @returns {string} Canonical category key.
 */
export function inferCategory(explicit, text, tags = []) {
  const raw = String(explicit ?? '').trim().toLowerCase();
  if (raw) {
    if (CATEGORY_KEYS.includes(/** @type {any} */ (raw))) return raw;
    for (const key of CATEGORY_KEYS) {
      if (CATEGORIES[key].label.toLowerCase() === raw) return key;
    }
  }
  const hay = `${text} ${tags.join(' ')}`.toLowerCase();
  let bestKey = 'other';
  let bestScore = 0;
  for (const key of CATEGORY_KEYS) {
    if (key === 'other') continue;
    const hits = matchWords(hay, CATEGORIES[key].keywords);
    if (hits.length > bestScore) {
      bestScore = hits.length;
      bestKey = key;
    }
  }
  return bestKey;
}

/**
 * Return header aliases for mapping arbitrary JSON/CSV keys.
 * @returns {Readonly<Record<string, readonly string[]>>} Alias map.
 */
function headerAliases() {
  return {
    date: ['date', 'day', 'when', 'timestamp', 'month', 'period'],
    text: ['text', 'note', 'notes', 'description', 'summary', 'journal', 'entry', 'content', 'event', 'detail'],
    category: ['category', 'cat', 'area', 'domain', 'type'],
    hours: ['hours', 'hrs', 'time', 'effort', 'duration'],
    amount: ['amount', 'cost', 'expense', 'spend', 'spent', 'money', 'price', 'budget', 'value'],
    tags: ['tags', 'tag', 'labels', 'label', 'keywords'],
    private: ['private', 'privacy', 'secret', 'confidential'],
  };
}

/**
 * Find the actual key in a row matching a field alias.
 * @param {Record<string, unknown>} row Source row.
 * @param {readonly string[]} aliases Candidate keys.
 * @returns {string|null} Matching key.
 */
function findRowKey(row, aliases) {
  const keys = Object.keys(row);
  const lowered = keys.map((k) => k.trim().toLowerCase());
  for (const alias of aliases) {
    const idx = lowered.indexOf(alias);
    if (idx !== -1) return keys[idx];
  }
  return null;
}

/**
 * Map a raw row object to a normalized (id-less) evidence entry.
 * @param {Record<string, unknown>} row Raw row.
 * @param {object} [options] Options.
 * @param {number} [options.defaultYear=2024] Default year.
 * @param {string} [options.source='notes'] Source format.
 * @returns {{ entry: EvidenceEntry|null, warning: string|null }} Entry or warning.
 */
export function mapRowToEntry(row, options = {}) {
  const { defaultYear = 2024, source = 'notes' } = options;
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    return { entry: null, warning: 'Skipped non-object row.' };
  }
  const aliases = headerAliases();
  const get = (field) => {
    const key = findRowKey(row, aliases[field]);
    return key === null ? undefined : row[key];
  };

  const rawText = normalizeText(get('text'));
  if (!rawText) return { entry: null, warning: 'Skipped row without text.' };

  const dateParsed = normalizeDate(get('date'), defaultYear);
  const tags = normalizeTags(get('tags'));
  const explicitPrivate = parseBool(get('private'));
  const category = inferCategory(get('category'), rawText, tags);
  const text = sanitizeString(rawText, 4000);
  const sentiment = detectSentiment(text);

  /** @type {EvidenceEntry} */
  const entry = {
    id: '',
    date: dateParsed.iso,
    year: dateParsed.year,
    month: dateParsed.month,
    monthLabel: formatMonthLabel(dateParsed.month, dateParsed.year),
    monthOnly: dateParsed.monthOnly,
    text,
    category,
    tags,
    hours: sanitizeNumber(get('hours'), { min: 0, max: 10000, fallback: 0, decimals: 2 }),
    amount: sanitizeNumber(get('amount'), { min: -1e9, max: 1e9, fallback: 0, decimals: 2 }),
    private: explicitPrivate || tags.includes('private'),
    sentiment,
    source,
  };
  return { entry, warning: null };
}

/**
 * Parse delimited text (CSV/TSV) honoring double-quoted fields.
 * @param {string} text Raw delimited text.
 * @param {string} [delimiter=','] Field delimiter.
 * @returns {string[][]} Rows of cells.
 */
export function parseDelimited(text, delimiter = ',') {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/**
 * Detect whether the header row looks like a header (has known aliases).
 * @param {string[]} firstRow First row cells.
 * @returns {boolean} True if header.
 */
function looksLikeHeader(firstRow) {
  const aliases = headerAliases();
  const all = Object.values(aliases).flat();
  let matches = 0;
  for (const cell of firstRow) {
    if (all.includes(cell.trim().toLowerCase())) matches += 1;
  }
  return matches >= 2;
}

/**
 * Convert a delimited table into entry objects.
 * @param {string[][]} table Parsed table.
 * @param {object} [options] Options.
 * @param {string} [options.source='csv'] Source format.
 * @param {number} [options.defaultYear=2024] Default year.
 * @returns {Array<Record<string, string>>} Row objects.
 */
function tableToRowObjects(table, options = {}) {
  const { source = 'csv', defaultYear = 2024 } = options;
  if (table.length === 0) return [];
  const hasHeader = looksLikeHeader(table[0]);
  const fallbackHeaders = ['date', 'text', 'category', 'hours', 'amount', 'tags', 'private'];
  const headers = hasHeader
    ? table[0].map((h, i) => (h.trim() || fallbackHeaders[i] || `col${i}`))
    : fallbackHeaders;
  const dataRows = hasHeader ? table.slice(1) : table;
  return dataRows.map((cells) => {
    /** @type {Record<string, string>} */
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = cells[i] ?? '';
    });
    // If there is no header and no date column, treat first cell as date only when parseable.
    if (!hasHeader && !normalizeDate(obj.date, defaultYear).valid && obj.date) {
      obj.text = `${obj.date} ${obj.text}`.trim();
      obj.date = '';
    }
    return obj;
  });
}

/**
 * Parse CSV text into raw row objects.
 * @param {string} text CSV text.
 * @param {object} [options] Options.
 * @returns {Array<Record<string, string>>} Row objects.
 */
export function parseCSV(text, options = {}) {
  return tableToRowObjects(parseDelimited(text, ','), { ...options, source: 'csv' });
}

/**
 * Parse TSV text into raw row objects.
 * @param {string} text TSV text.
 * @param {object} [options] Options.
 * @returns {Array<Record<string, string>>} Row objects.
 */
export function parseTSV(text, options = {}) {
  return tableToRowObjects(parseDelimited(text, '\t'), { ...options, source: 'tsv' });
}

/**
 * Parse JSON text (array of objects, or `{ entries | rows | data: [...] }`).
 * @param {string} text JSON text.
 * @returns {{ rows: Array<Record<string, unknown>>, warnings: string[] }} Parsed rows and warnings.
 */
export function parseJSON(text) {
  /** @type {string[]} */
  const warnings = [];
  try {
    const parsed = JSON.parse(String(text ?? ''));
    /** @type {unknown} */
    let rawList = parsed;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = /** @type {Record<string, unknown>} */ (parsed);
      rawList = obj.entries ?? obj.rows ?? obj.data ?? null;
    }
    if (!Array.isArray(rawList)) {
      warnings.push('JSON root was not an array of entries (looked for entries/rows/data).');
      return { rows: [], warnings };
    }
    /** @type {Array<Record<string, unknown>>} */
    const rows = [];
    for (const item of rawList) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        rows.push(/** @type {Record<string, unknown>} */ (item));
      } else {
        warnings.push('Skipped non-object JSON item.');
      }
    }
    return { rows, warnings };
  } catch (err) {
    warnings.push(`Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`);
    return { rows: [], warnings };
  }
}

/**
 * Extract a leading date prefix from a line of notes.
 * @param {string} line Input line.
 * @returns {{ dateText: string, remainder: string }} Split result.
 */
function splitDatePrefix(line) {
  const re = /^\s*(?:[-*•]\s*)?(\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\s*(?:[-–—:|,]|\s)\s*(.*)$/;
  const m = line.match(re);
  if (m) return { dateText: m[1], remainder: m[2] || '' };
  return { dateText: '', remainder: line };
}

/**
 * Parse Markdown text (bullets, date-prefixed lines, paragraphs, or pipe tables).
 * @param {string} text Markdown text.
 * @returns {Array<Record<string, string>>} Raw row objects.
 */
export function parseMarkdown(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  // Detect a simple pipe table.
  const pipeRows = lines.filter((l) => l.includes('|') && l.trim() !== '');
  if (pipeRows.length >= 2 && pipeRows.some((l) => /^\s*\|?\s*:?-{2,}/.test(l))) {
    const table = pipeRows
      .filter((l) => !/^\s*\|?\s*:?-{2,}/.test(l))
      .map((l) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim()));
    return tableToRowObjects(table, { source: 'markdown' });
  }
  const rows = parsePrerenderedNotes(lines, 'markdown');
  return rows;
}

/**
 * Parse freeform notes into raw row objects.
 * @param {string} text Notes text.
 * @returns {Array<Record<string, string>>} Raw row objects.
 */
export function parseFreeform(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  return parsePrerenderedNotes(lines, 'notes');
}

/**
 * Shared note-block parser for Markdown and freeform text.
 * Splits on bullets, date-prefixed lines, headings, and blank-line paragraphs.
 * @param {string[]} lines Input lines.
 * @param {string} source Source label.
 * @returns {Array<Record<string, string>>} Raw row objects.
 */
function parsePrerenderedNotes(lines, source) {
  /** @type {Array<Record<string, string>>} */
  const rows = [];
  /** @type {string[]} */
  let paragraph = [];

  const flushParagraph = () => {
    const joined = paragraph.join(' ').trim();
    paragraph = [];
    if (!joined) return;
    const { dateText, remainder } = splitDatePrefix(joined);
    rows.push({ date: dateText, text: remainder || joined, source });
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      flushParagraph();
      continue;
    }
    if (/^[-*•]\s+/.test(line)) {
      flushParagraph();
      const content = line.replace(/^[-*•]\s+/, '');
      const { dateText, remainder } = splitDatePrefix(content);
      rows.push({ date: dateText, text: remainder || content, source });
      continue;
    }
    if (/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})\b/.test(line)) {
      flushParagraph();
      const { dateText, remainder } = splitDatePrefix(line);
      rows.push({ date: dateText, text: remainder || line, source });
      continue;
    }
    paragraph.push(line);
  }
  flushParagraph();
  return rows;
}

/**
 * Sniff the input format from filename or content shape.
 * @param {string} text Raw input.
 * @param {string} [filename] Optional filename.
 * @returns {'csv'|'tsv'|'json'|'markdown'|'notes'} Detected format.
 */
export function detectFormat(text, filename = '') {
  const ext = String(filename).toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
  if (ext === '.csv') return 'csv';
  if (ext === '.tsv') return 'tsv';
  if (ext === '.json') return 'json';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.txt') return 'notes';

  const trimmed = String(text ?? '').trim();
  if (!trimmed) return 'notes';
  if (/^[[{]/.test(trimmed)) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // fall through
    }
  }
  const firstLine = trimmed.split(/\r?\n/)[0];
  if (firstLine.includes('\t')) return 'tsv';
  const commaCount = (firstLine.match(/,/g) || []).length;
  if (commaCount >= 2 && looksLikeHeader(firstLine.split(','))) return 'csv';
  if (/^#{1,6}\s+/m.test(trimmed) || /^\s*\|.*\|\s*$/m.test(trimmed) || /^\s*[-*•]\s+/m.test(trimmed)) {
    return 'markdown';
  }
  return 'notes';
}

/**
 * Assign sequential evidence IDs (`ev-001`…) to entries without mutating inputs.
 * @param {Array<Partial<EvidenceEntry>>} entries Entries.
 * @param {number} [startIndex=0] Zero-based offset.
 * @returns {EvidenceEntry[]} Entries with IDs.
 */
export function assignEvidenceIds(entries, startIndex = 0) {
  return entries.map((entry, i) => ({
    ...entry,
    id: `ev-${String(startIndex + i + 1).padStart(3, '0')}`,
  }));
}

/**
 * Parse raw text or rows into normalized evidence entries.
 * @param {string|Array<Record<string, unknown>>} input Raw text or row objects.
 * @param {object} [options] Options.
 * @param {string} [options.filename] Filename for format detection.
 * @param {string} [options.format] Forced format.
 * @param {number} [options.defaultYear=2024] Default year.
 * @param {number} [options.startIndex=0] ID offset.
 * @returns {{ format: string, entries: EvidenceEntry[], warnings: string[] }} Normalized output.
 */
export function parseInput(input, options = {}) {
  const { filename = '', format = '', defaultYear = 2024, startIndex = 0 } = options;
  /** @type {string[]} */
  const warnings = [];
  /** @type {Record<string, unknown>[]} */
  let rows = [];

  if (Array.isArray(input)) {
    rows = input;
    const fmt = format || 'json';
    const mapped = rows.map((row) => mapRowToEntry(row, { defaultYear, source: fmt }));
    mapped.forEach((m) => m.warning && warnings.push(m.warning));
    const entries = mapped.filter((m) => m.entry).map((m) => /** @type {EvidenceEntry} */ (m.entry));
    return { format: fmt, entries: assignEvidenceIds(entries, startIndex), warnings };
  }

  const text = String(input ?? '');
  const fmt = format || detectFormat(text, filename);
  if (text.length > 4 * 1024 * 1024) warnings.push('Input is large; only the first chunk is processed.');
  const clipped = text.slice(0, 4 * 1024 * 1024);

  if (fmt === 'json') {
    const parsed = parseJSON(clipped);
    rows = parsed.rows;
    warnings.push(...parsed.warnings);
  } else if (fmt === 'csv') {
    rows = parseCSV(clipped, { defaultYear });
  } else if (fmt === 'tsv') {
    rows = parseTSV(clipped, { defaultYear });
  } else if (fmt === 'markdown') {
    rows = parseMarkdown(clipped);
  } else {
    rows = parseFreeform(clipped);
  }

  const mapped = rows.map((row) => mapRowToEntry(row, { defaultYear, source: fmt }));
  mapped.forEach((m) => m.warning && warnings.push(m.warning));
  let entries = mapped.filter((m) => m.entry).map((m) => /** @type {EvidenceEntry} */ (m.entry));
  if (entries.length > INGESTION.MAX_ENTRIES) {
    warnings.push(`Entry limit reached; truncated to ${INGESTION.MAX_ENTRIES} entries.`);
    entries = entries.slice(0, INGESTION.MAX_ENTRIES);
  }
  return { format: fmt, entries: assignEvidenceIds(entries, startIndex), warnings };
}

/**
 * Detect thin-evidence gaps across months, categories, and overall volume.
 * @param {EvidenceEntry[]} entries Normalized entries.
 * @param {object} [options] Options.
 * @param {boolean} [options.fullYear=true] Evaluate all 12 months.
 * @returns {ThinEvidenceReport} Gap report.
 */
export function detectThinEvidence(entries, options = {}) {
  const { fullYear = true } = options;
  const list = Array.isArray(entries) ? entries : [];
  const yearCounts = new Map();
  for (const e of list) {
    if (e.year) yearCounts.set(e.year, (yearCounts.get(e.year) || 0) + 1);
  }
  let year = 0;
  let maxCount = -1;
  for (const [y, c] of yearCounts.entries()) {
    if (c > maxCount) {
      maxCount = c;
      year = y;
    }
  }

  const monthCounts = new Array(13).fill(0);
  for (const e of list) {
    if (e.month && e.month >= 1 && e.month <= 12) monthCounts[e.month] += 1;
  }
  const lastMonth = fullYear ? 12 : Math.max(1, ...list.map((e) => e.month || 1));

  /** @type {MonthGap[]} */
  const months = [];
  /** @type {number[]} */
  const thinMonths = [];
  /** @type {number[]} */
  const missingMonths = [];
  for (let m = 1; m <= lastMonth; m += 1) {
    const count = monthCounts[m];
    /** @type {'missing'|'thin'|'ok'} */
    let status = 'ok';
    if (count === 0) {
      status = 'missing';
      missingMonths.push(m);
    } else if (count < THIN_EVIDENCE.MIN_ENTRIES_PER_MONTH) {
      status = 'thin';
      thinMonths.push(m);
    }
    months.push({ month: m, label: MONTHS_SHORT[m - 1], count, status });
  }

  const catCounts = new Map();
  for (const e of list) {
    catCounts.set(e.category, (catCounts.get(e.category) || 0) + 1);
  }
  const categories = [];
  const thinCategories = [];
  for (const key of CATEGORY_KEYS) {
    if (key === 'other' && !catCounts.has(key)) continue;
    const count = catCounts.get(key) || 0;
    if (count === 0 && list.length === 0) continue;
    const status = count > 0 && count < THIN_EVIDENCE.MIN_ENTRIES_PER_CATEGORY ? 'thin' : 'ok';
    if (status === 'thin') thinCategories.push(key);
    if (count > 0 || status === 'thin') {
      categories.push({ category: key, label: CATEGORIES[key].label, count, status });
    }
  }

  const adequateMonths = months.filter((m) => m.status === 'ok').length;
  const coverageRatio = months.length ? adequateMonths / months.length : 0;
  const overallThin = list.length < THIN_EVIDENCE.MIN_ENTRIES_PER_YEAR;
  const badges = [];
  if (thinMonths.length > 0) {
    badges.push(`Thin Evidence: ${thinMonths.map((m) => MONTHS_SHORT[m - 1]).join(', ')}`);
  }
  if (missingMonths.length > 0) {
    badges.push(`No Data: ${missingMonths.map((m) => MONTHS_SHORT[m - 1]).join(', ')}`);
  }
  if (thinCategories.length > 0) {
    badges.push(`Thin Evidence: ${thinCategories.map((c) => CATEGORIES[/** @type {any} */ (c)].label).join(', ')}`);
  }
  if (overallThin) badges.push('Thin Evidence: sparse year overall');

  return {
    totalEntries: list.length,
    year,
    months,
    categories,
    thinMonths,
    missingMonths,
    thinCategories,
    overallThin,
    coverageRatio: Math.round(coverageRatio * 100) / 100,
    badges,
  };
}

/**
 * Build 12-month aggregates for an entry list.
 * @param {EvidenceEntry[]} entries Entries.
 * @returns {Array<{ month: number, label: string, count: number, avgSentiment: number, avgEnergyScore: number, hours: number, amount: number }>} Monthly buckets.
 */
export function buildMonthlyBuckets(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const buckets = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    label: MONTHS_SHORT[i],
    items: [],
  }));
  for (const e of list) {
    if (e.month && e.month >= 1 && e.month <= 12) buckets[e.month - 1].items.push(e);
  }
  return buckets.map((b) => {
    const count = b.items.length;
    const avgSentiment = count ? b.items.reduce((s, e) => s + (e.sentiment?.score || 0), 0) / count : 0;
    const energyMap = { high: 1, medium: 0, low: -1 };
    const avgEnergyScore = count
      ? b.items.reduce((s, e) => s + (energyMap[e.sentiment?.energy || 'medium'] ?? 0), 0) / count
      : 0;
    const hours = b.items.reduce((s, e) => s + (e.hours || 0), 0);
    const amount = b.items.reduce((s, e) => s + (e.amount || 0), 0);
    return {
      month: b.month,
      label: b.label,
      count,
      avgSentiment: Math.round(avgSentiment * 100) / 100,
      avgEnergyScore: Math.round(avgEnergyScore * 100) / 100,
      hours: Math.round(hours * 100) / 100,
      amount: Math.round(amount * 100) / 100,
    };
  });
}

/**
 * Full text ingestion with format sniffing, normalization, IDs, and gap report.
 * @param {string} text Raw pasted text.
 * @param {object} [options] Options (filename, format, defaultYear, startIndex).
 * @returns {IngestResult} Result with entries and thin-evidence report.
 */
export function ingestText(text, options = {}) {
  const parsed = parseInput(text, options);
  return {
    format: parsed.format,
    entries: parsed.entries,
    warnings: parsed.warnings,
    thinEvidence: detectThinEvidence(parsed.entries),
  };
}

/**
 * Ingest an array of raw row objects (e.g., demo datasets or uploaded JSON).
 * @param {Array<Record<string, unknown>>} rows Raw rows.
 * @param {object} [options] Options.
 * @returns {IngestResult} Result.
 */
export function ingestRows(rows, options = {}) {
  const parsed = parseInput(rows, { ...options, format: options.format || 'json' });
  return {
    format: parsed.format,
    entries: parsed.entries,
    warnings: parsed.warnings,
    thinEvidence: detectThinEvidence(parsed.entries),
  };
}

/**
 * True when a text matches any goal-start indicator.
 * @param {string} text Entry text.
 * @returns {boolean} Match.
 */
export function hasGoalStart(text) {
  const lower = String(text ?? '').toLowerCase();
  return GOAL_START_WORDS.some((w) => lower.includes(w));
}

/**
 * True when a text matches any goal-abandon indicator.
 * @param {string} text Entry text.
 * @returns {boolean} Match.
 */
export function hasGoalAbandon(text) {
  const lower = String(text ?? '').toLowerCase();
  return GOAL_ABANDON_WORDS.some((w) => lower.includes(w));
}
