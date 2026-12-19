/**
 * @file Security & privacy helpers for YearLens Studio.
 * Zero dependencies. All HTML output must pass through these helpers.
 */

const HTML_ESCAPE_MAP = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
});

/** Allowed HTML tags for setSanitizedHTML. @type {readonly string[]} */
const ALLOWED_TAGS = Object.freeze([
  'p', 'br', 'strong', 'em', 'b', 'i', 'u', 'ul', 'ol', 'li',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code', 'pre',
  'span', 'div', 'section', 'article', 'header', 'footer', 'small', 'hr',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a',
]);

/** Allowed attributes. @type {readonly string[]} */
const ALLOWED_ATTRS = Object.freeze(['href', 'title', 'class', 'aria-label', 'data-evidence', 'target', 'rel']);

/**
 * Escape a value for safe insertion into HTML text or attributes.
 * @param {unknown} value Any value.
 * @returns {string} Escaped string.
 */
export function escapeHTML(value) {
  const str = value === null || value === undefined ? '' : String(value);
  return str.replace(/[&<>"'`]/g, (ch) => HTML_ESCAPE_MAP[ch] || ch);
}

/**
 * Sanitize an arbitrary value to a trimmed, length-bounded plain string.
 * Strips control characters and angle brackets (defense in depth).
 * @param {unknown} value Any value.
 * @param {number} [maxLength=2000] Maximum length.
 * @returns {string} Sanitized string.
 */
export function sanitizeString(value, maxLength = 2000) {
  const limit = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : 2000;
  if (value === null || value === undefined) return '';
  return String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, limit);
}

/**
 * Parse and clamp a numeric value.
 * @param {unknown} value Any value.
 * @param {object} [options] Options.
 * @param {number} [options.min=-1e12] Minimum.
 * @param {number} [options.max=1e12] Maximum.
 * @param {number} [options.fallback=0] Fallback when NaN.
 * @param {number} [options.decimals=2] Decimal places.
 * @returns {number} Finite clamped number.
 */
export function sanitizeNumber(value, options = {}) {
  const { min = -1e12, max = 1e12, fallback = 0, decimals = 2 } = options;
  const raw = typeof value === 'string' ? value.replace(/[$€£,\s]/g, '') : value;
  let num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) num = fallback;
  const clamped = Math.min(max, Math.max(min, num));
  const factor = 10 ** Math.max(0, Math.floor(decimals));
  return Math.round(clamped * factor) / factor;
}

/**
 * Generate a cryptographically strong random ID.
 * @param {string} [prefix='id'] Prefix.
 * @returns {string} ID like `id-3f9a1c...`.
 */
export function generateSecureId(prefix = 'id') {
  const safePrefix = sanitizeString(prefix, 24).replace(/[^a-zA-Z0-9_-]/g, '') || 'id';
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${safePrefix}-${hex}`;
}

/**
 * Sanitize a URL for href attributes. Only http(s), mailto, and relative/fragment URLs.
 * @param {unknown} url Candidate URL.
 * @returns {string} Safe URL or '#'.
 */
export function sanitizeURL(url) {
  const raw = String(url ?? '').trim();
  if (!raw) return '#';
  if (/^(https?:|mailto:)/i.test(raw)) return raw.replace(/[\u0000-\u001F"'<>`]/g, '');
  if (/^(\/|#|\.\/|\.\.\/)/.test(raw)) return raw.replace(/["'<>`]/g, '');
  return '#';
}

/**
 * Sanitize an HTML string using an allowlist tokenizer approach.
 * Strips scripts, event handlers, javascript: URLs, styles, and unknown tags.
 * @param {unknown} html Untrusted HTML.
 * @returns {string} Sanitized HTML.
 */
export function sanitizeHTML(html) {
  let input = String(html ?? '');
  // Remove dangerous blocks entirely.
  input = input.replace(/<\s*(script|style|iframe|object|embed|svg|math|template|noscript)[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  input = input.replace(/<\s*(script|style|iframe|object|embed|svg|math|template|noscript)[^>]*\/?>/gi, '');
  input = input.replace(/<!--[\s\S]*?-->/g, '');
  input = input.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

  /** @type {string[]} */
  const out = [];
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
  let lastIndex = 0;
  let match;
  while ((match = tagRe.exec(input)) !== null) {
    out.push(escapeHTML(input.slice(lastIndex, match.index)));
    lastIndex = tagRe.lastIndex;
    const closing = match[1] === '/';
    const tag = match[2].toLowerCase();
    if (!ALLOWED_TAGS.includes(tag)) continue;
    if (closing) {
      out.push(`</${tag}>`);
      continue;
    }
    const attrs = sanitizeAttributes(match[3] || '', tag);
    out.push(`<${tag}${attrs}>`);
  }
  out.push(escapeHTML(input.slice(lastIndex)));
  return out.join('');
}

/**
 * Sanitize attributes of an allowed tag.
 * @param {string} raw Raw attribute text.
 * @param {string} tag Lowercase tag name.
 * @returns {string} Safe attribute string (leading space) or ''.
 */
function sanitizeAttributes(raw, tag) {
  /** @type {string[]} */
  const parts = [];
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = attrRe.exec(raw)) !== null) {
    const name = m[1].toLowerCase();
    if (!ALLOWED_ATTRS.includes(name)) continue;
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    if (name === 'href' || name === 'target' || name === 'rel') {
      if (tag !== 'a') continue;
      if (name === 'href') {
        const url = sanitizeURL(value);
        if (url === '#') continue;
        parts.push(`href="${escapeHTML(url)}"`);
        continue;
      }
      if (name === 'target') {
        if (value !== '_blank' && value !== '_self') continue;
        parts.push('target="_blank"');
        parts.push('rel="noopener noreferrer"');
        continue;
      }
      parts.push(`rel="${escapeHTML(value)}"`);
      continue;
    }
    parts.push(`${name}="${escapeHTML(value)}"`);
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}

/**
 * Safely replace an element's content with sanitized HTML.
 * Never assigns raw untrusted strings to innerHTML.
 * @param {Element|null} element Target element.
 * @param {unknown} html Untrusted HTML.
 * @returns {boolean} True if set.
 */
export function setSanitizedHTML(element, html) {
  if (!element || typeof element !== 'object' || !('innerHTML' in element)) return false;
  const safe = sanitizeHTML(html);
  // Re-escape fully via allowlist above; final assignment is sanitized.
  element.innerHTML = safe; // eslint-disable-line no-param-reassign
  return true;
}

/**
 * Safely set plain text content.
 * @param {Element|null} element Target element.
 * @param {unknown} text Plain text.
 * @returns {boolean} True if set.
 */
export function setTextContent(element, text) {
  if (!element || typeof element !== 'object' || !('textContent' in element)) return false;
  element.textContent = String(text ?? ''); // eslint-disable-line no-param-reassign
  return true;
}

/**
 * Privacy predicate for an evidence entry.
 * @param {object} entry Evidence entry.
 * @param {object} [privacyConfig] Rules.
 * @param {string[]} [privacyConfig.privateTags] Tags that mark entries private.
 * @param {string[]} [privacyConfig.privateKeywords] Keywords that mark entries private.
 * @param {string[]} [privacyConfig.privateIds] Entry IDs explicitly marked private.
 * @returns {boolean} True if private.
 */
export function isEntryPrivate(entry, privacyConfig = {}) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.private === true) return true;
  const { privateTags = ['private'], privateKeywords = [], privateIds = [] } = privacyConfig;
  if (entry.id && privateIds.includes(entry.id)) return true;
  const tags = Array.isArray(entry.tags) ? entry.tags.map((t) => String(t).toLowerCase()) : [];
  const loweredTags = privateTags.map((t) => String(t).toLowerCase());
  if (tags.some((tag) => loweredTags.includes(tag))) return true;
  if (privateKeywords.length > 0) {
    const hay = `${entry.text || ''} ${entry.category || ''} ${tags.join(' ')}`.toLowerCase();
    if (privateKeywords.some((kw) => kw && hay.includes(String(kw).toLowerCase()))) return true;
  }
  return false;
}

/**
 * Filter entries into public and private sets with an audit trail.
 * @param {object[]} entries Evidence entries.
 * @param {object} [privacyConfig] Rules (see isEntryPrivate).
 * @returns {{ publicEntries: object[], privateEntries: object[], removedCount: number, removedIds: string[] }} Filter result.
 */
export function filterPrivateEntries(entries, privacyConfig = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const publicEntries = [];
  const privateEntries = [];
  for (const entry of list) {
    if (isEntryPrivate(entry, privacyConfig)) privateEntries.push(entry);
    else publicEntries.push(entry);
  }
  return {
    publicEntries,
    privateEntries,
    removedCount: privateEntries.length,
    removedIds: privateEntries.map((e) => e.id),
  };
}

/**
 * Redact private entries from a free-text string by replacing explicit IDs and private keywords.
 * @param {unknown} text Input text.
 * @param {object[]} privateEntries Private entries.
 * @param {object} [privacyConfig] Rules.
 * @returns {{ text: string, redactions: number }} Redacted text and count.
 */
export function redactPrivateText(text, privateEntries = [], privacyConfig = {}) {
  let result = String(text ?? '');
  let redactions = 0;
  for (const entry of privateEntries) {
    if (entry?.id && result.includes(entry.id)) {
      result = result.split(entry.id).join('[REDACTED]');
      redactions += 1;
    }
  }
  const keywords = Array.isArray(privacyConfig.privateKeywords) ? privacyConfig.privateKeywords : [];
  for (const kw of keywords) {
    if (!kw || kw.length < 3) continue;
    const re = new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    result = result.replace(re, () => {
      redactions += 1;
      return '[REDACTED]';
    });
  }
  return { text: result, redactions };
}

/**
 * Deep-clone plain data safely (no prototype pollution keys).
 * @param {unknown} value Data.
 * @returns {unknown} Cloned value.
 */
export function safeClone(value) {
  if (Array.isArray(value)) return value.map(safeClone);
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      out[key] = safeClone(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return out;
  }
  return value;
}
