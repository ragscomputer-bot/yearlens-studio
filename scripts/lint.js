#!/usr/bin/env node
/**
 * @file Static security and hygiene linter for YearLens Studio.
 * Zero external dependencies. Scans JS source files for forbidden patterns:
 *  - eval / new Function
 *  - raw innerHTML/outerHTML assignment with unsanitized variables
 *  - document.write
 *  - persisting API keys to localStorage/sessionStorage
 *  - hardcoded Gemini API keys
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const IGNORED_DIRS = new Set(['node_modules', '.git', '.vercel', 'dist', 'coverage']);
const SCAN_EXTENSIONS = new Set(['.js', '.mjs']);

/**
 * Recursively collect JavaScript files.
 * @param {string} dir Directory to traverse.
 * @param {string[]} [acc] Accumulator.
 * @returns {string[]} Absolute file paths.
 */
function collectFiles(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (IGNORED_DIRS.has(name)) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) {
      collectFiles(full, acc);
    } else if (SCAN_EXTENSIONS.has(extname(name))) {
      acc.push(full);
    }
  }
  return acc;
}

/**
 * Strip comments and string literals so pattern checks focus on executable code.
 * @param {string} source Raw source text.
 * @returns {string} Sanitized-for-analysis source.
 */
function stripCommentsAndStrings(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

/** @type {{ name: string, test: (line: string, file: string) => boolean, message: string }[]} */
const RULES = [
  {
    name: 'no-eval',
    test: (line) => /\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line),
    message: 'Forbidden dynamic code execution (eval / new Function).',
  },
  {
    name: 'no-document-write',
    test: (line) => /\bdocument\.write(?:ln)?\s*\(/.test(line),
    message: 'Forbidden document.write usage.',
  },
  {
    name: 'no-unsanitized-innerhtml',
    test: (line, file) =>
      !file.endsWith('security.js') &&
      /\.(?:innerHTML|outerHTML)\s*=\s*(?!\s*(?:''|""|``|escapeHTML\(|sanitizeString\(|sanitizeNumber\())[^;\n]+/.test(line),
    message: 'Raw innerHTML/outerHTML assignment must use escapeHTML()/sanitize helpers or setSanitizedHTML().',
  },
  {
    name: 'no-unsanitized-insertadjacenthtml',
    test: (line, file) =>
      !file.endsWith('security.js') &&
      /\.insertAdjacentHTML\s*\(/.test(line),
    message: 'Use setSanitizedHTML() instead of insertAdjacentHTML().',
  },
];

/**
 * Additional raw-text rules that need access to unmodified source.
 * @type {{ name: string, test: (text: string) => boolean, message: string }[]}
 */
const RAW_RULES = [
  {
    name: 'no-persisted-api-key',
    test: (text) =>
      /(?:localStorage|sessionStorage)\s*\.\s*setItem\s*\([^)]*api[_-]?key/i.test(text) ||
      /(?:localStorage|sessionStorage)\s*\[[^\]]*api[_-]?key/i.test(text) ||
      /(?:localStorage|sessionStorage)\s*\.\s*api[_-]?key\s*=/i.test(text),
    message: 'API keys must never be persisted to localStorage or sessionStorage.',
  },
  {
    name: 'no-hardcoded-api-key',
    test: (text) => /AIza[0-9A-Za-z_-]{20,}/.test(text),
    message: 'Hardcoded Google API key detected.',
  },
];

/**
 * Remove comment-only lines for raw text checks.
 * @param {string} source Source text.
 * @returns {string} Source without line/block comments.
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

/**
 * Lint one file.
 * @param {string} filePath Absolute path.
 * @returns {string[]} Human-readable violation lines.
 */
function lintFile(filePath) {
  const rel = relative(ROOT, filePath);
  const source = readFileSync(filePath, 'utf8');
  const codeLines = stripCommentsAndStrings(source).split('\n');
  const rawNoComments = stripComments(source);
  const violations = [];

  codeLines.forEach((line, idx) => {
    for (const rule of RULES) {
      try {
        if (rule.test(line, filePath)) {
          violations.push(`${rel}:${idx + 1} [${rule.name}] ${rule.message}`);
        }
      } catch {
        // Ignore regex edge errors on malformed lines.
      }
    }
  });

  for (const rule of RAW_RULES) {
    if (rule.test(rawNoComments)) {
      violations.push(`${rel} [${rule.name}] ${rule.message}`);
    }
  }

  return violations;
}

/**
 * Run the linter.
 * @returns {{ files: number, violations: string[] }} Result summary.
 */
export function runLint() {
  const files = collectFiles(ROOT);
  /** @type {string[]} */
  const violations = [];
  for (const file of files) {
    violations.push(...lintFile(file));
  }
  return { files: files.length, violations };
}

// CLI entry
const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const { files, violations } = runLint();
  if (violations.length > 0) {
    console.error(`✗ Lint failed with ${violations.length} violation(s) across ${files} file(s):`);
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(`✓ Lint passed: ${files} file(s) scanned, 0 violations.`);
}
