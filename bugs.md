# YearLens Studio — Repository Audit

Audited: `index.html`, `styles.css`, `app.js`, `test.js`, `scripts/lint.js`, `vercel.json`, `package.json`, and every file in `src/`.
No code files were modified; this document is the only artifact.

## Verification summary (exact output)

- `node test.js` → `✓ PASS — 54 passed, 0 failed across 10 suites` (exit 0)
- `node scripts/lint.js` → `✓ Lint passed: 16 file(s) scanned, 0 violations.` (exit 0)

(Note: suite 9 emits Node's `ExperimentalWarning: localStorage is not available because --localstorage-file was not provided`; it is a warning, not a failure.)

---

## CRITICAL

### C1. A private keyword/ID/text typed into the story title still reaches the Shareable Story, and the "redacted" fallback keeps it

- **Files/lines:** `src/story-engine.js:432-433` (`buildStory`: `title`/`subtitle` are only `sanitizeString`-ed, not redacted), `src/story-engine.js:463-464` (leak verification), `src/story-engine.js:469-475` and `:487-491` (fallback title `"<title> (redacted)"` is returned even when `finalCheck.safe === false`).
- **What is wrong:** private keywords, entry IDs, and long private snippets in `params.title` (and `params.narrative`) are copied into the Markdown/HTML. Verification detects them, but the fallback reuses the same title, so the leaked value is still returned and rendered by `renderStory` (`src/ui-renderers.js:865-886`) with `verified: false`.
- **Repro:** `buildStory({ entries, insights, privacy: { privateKeywords: ['therapy'] }, title: 'Therapy year 2024' })` →
  `title: "Therapy year 2024 (redacted)"`, `audit.verified: false`, `audit.leaks: ['Private keyword leaked: therapy']`, and `markdown` still contains `Therapy`.
- **Smallest fix:** redact before rendering: `const title = redactTitle(sanitizeString(params.title, 120)) || ...` using `redactPrivateText(value, privateEntries, privacy)` for title and narrative (and add its counts to `redactedMentions`). In the fallback, use a constant safe title (`'Year in Review (redacted)'`) and, if `finalCheck.safe` is still false, return no user-derived title at all.

---

## MODERATE

### M1. `enhanceReflectionNarrative` sends private-linked insight IDs/titles to Gemini when `sendPrivate` is false

- **File/lines:** `src/ai.js:231-245` (`enhanceReflectionNarrative`, especially `:241` `keyPoints` and `:244` prompt).
- **What is wrong:** the evidence digest excludes private entries, but `keyPoints` is built from the full `report.insights`, including insights backed by private entries. Their titles and evidence IDs are sent to the external API.
- **Repro:** stub `globalThis.fetch`, set a key, call `enhanceReflectionNarrative(entries, analyzeYear(entries, { includePrivate: true }))`; the captured prompt contains `Most draining month: June [Thin Evidence; ev-002]` where `ev-002` is private.
- **Smallest fix:** before building `keyPoints`, filter `report.insights` to those whose `evidenceIds` contain no private ID (build a `Set` from entries where `isEntryPrivate(e, options.privacy)` is true) unless `options.sendPrivate === true`.

### M2. Story preview double-escapes the already-escaped story HTML

- **Files/lines:** `src/ui-renderers.js:865-886` (`renderStory` → `setSanitizedHTML(preview, story.html)`), root cause `src/security.js:124` and `:136` (`sanitizeHTML` re-runs `escapeHTML` on text that `story-engine` already escaped).
- **What is wrong:** entities are escaped twice, so the preview displays `&amp;`/`&lt;` literally instead of `&`/`<`.
- **Repro:** `sanitizeHTML('<p>A &amp; B &lt;img&gt; C</p>')` → `"<p>A &amp;amp; B &amp;lt;img&amp;gt; C</p>"`.
- **Smallest fix:** in `sanitizeHTML`, escape text with an entity-aware escaper (escape `&` only when it does not start a valid entity such as `&amp;`, `&lt;`, `&#39;`, `&#x27;`), or decode the story once before sanitizing. Keep the tag/attribute allowlist unchanged.

### M3. `sanitizeHTML` strips `role` from the story card, losing `role="article"` / `role="note"`

- **File/line:** `src/security.js:24` (`ALLOWED_ATTRS`), consumed by `src/ui-renderers.js:865-886`.
- **What is wrong:** the generated story HTML uses `role="article"` and `role="note"`, but `role` is not allowlisted, so the rendered preview loses those semantics.
- **Repro:** `sanitizeHTML('<article role="article" aria-label="x"><p role="note">y</p></article>')` → `"<article aria-label=\"x\"><p>y</p></article>"`.
- **Smallest fix:** add `'role'` to `ALLOWED_ATTRS` (optionally validate the value against a small role allowlist).

### M4. Insight cards always say "0 supporting entries"

- **File/line:** `src/ui-renderers.js:378` (`renderInsights`).
- **What is wrong:** it reads `ins.sampleSize`, but `ResolvedInsight` from `resolveInsights` (`src/qa-engine.js:189-218`) has no `sampleSize` field, so `Number(undefined) || 0` is always `0`.
- **Repro:** `Object.keys(resolveInsights(analyzeYear(personal).insights, {})[0])` has no `sampleSize`.
- **Smallest fix:** `const sample = Number(ins.sampleSize ?? (ins.evidenceIds?.length || 0));` and use `sample` for the label (or add `sampleSize` to `resolveInsights`' return object).

### M5. "Coverage looks adequate" is shown before any data exists

- **File/lines:** `src/ui-renderers.js:222-230` (`renderThinEvidenceSummary`).
- **What is wrong:** `!report` takes the same branch as "no badges", so the initial render (no entries, `state.thinEvidence === null`) claims coverage is adequate.
- **Smallest fix:** handle null separately: `if (!report) { return; }` (or render a neutral "No evidence yet" badge) before checking `report.badges.length`.

### M6. Coverage is reported as 100% while half the months are thin

- **Files/lines:** `app.js:109` (`renderEvidenceCoverage` uses `state.reflection.coverageRatio`), `src/reflection-engine.js:286-301` (`localCoverage` counts months with ≥1 entry), `src/reflection-engine.js:58` (typedef says "Thin-evidence month coverage"), `src/qa-engine.js:598` (answer says "adequate data").
- **What is wrong:** two different definitions are displayed side by side. For the personal demo, `analyzeYear(...).coverageRatio === 1` while `detectThinEvidence(...).coverageRatio === 0.5`; the bar and the Q&A say 100% while six month badges say "thin".
- **Repro:** `answerQuestion('What is my thin evidence?', { entries, reflection })` → `Evidence coverage: 100% of months have adequate data (18 entries total).`
- **Smallest fix:** in `localCoverage`, count a month as covered only when it has `THIN_EVIDENCE.MIN_ENTRIES_PER_MONTH` entries (import the constant), and pass `state.thinEvidence?.coverageRatio` to `renderEvidenceCoverage` in `app.js:109`.

### M7. Entry privacy toggle disagrees with the privacy audit for keyword-private entries

- **Files/lines:** `app.js:214-236` (`onToggleEntryPrivacy`), `src/ui-renderers.js:145-200` (`renderEntriesList`).
- **What is wrong:** `isPrivate` in the handler ignores `state.privacy.privateKeywords`, and the row badge/button use only `entry.private`. An entry made private by a keyword shows "Public" and a "Mark private" button; after toggling twice the row says Public while the Redaction Audit still counts it private.
- **Repro:** privacy keyword `therapy`, entry text "Therapy session", `private: false` → `isEntryPrivate` true, row shows Public.
- **Smallest fix:** pass `state.privacy` into `renderEntriesList` and display `isEntryPrivate(entry, privacy)`; in the handler, when the only reason is a keyword, disable the toggle with an explanation (e.g., "Matched private keyword: therapy") instead of flipping a flag that cannot clear it.

### M8. Effort trimming can empty a plan bucket, undoing the "every bucket has one action" guarantee

- **File/lines:** `src/planner-engine.js:315-345` (`allocateEffort`, trim at `:319`, final drop at `:342`).
- **What is wrong:** after the generator ensures one item per bucket, the allocator sorts by priority and trims the lowest-priority items, which can be the sole item of a bucket.
- **Repro:** personal demo, `effortLimitHoursPerWeek: 1` → buckets `{ keep: 2, stop: 1, start: 0, experiments: 1 }`.
- **Smallest fix:** during both trim loops, never remove the last remaining item of a bucket (skip candidates whose bucket count is 1); if the limit is still exceeded, reduce an existing allocation to the 0.25h minimum instead.

### M9. A "thin evidence admission" can be labeled Moderate (or Strong)

- **Files/lines:** `src/reflection-engine.js:471-487` (`analyzeYear` thin-evidence drafts), `src/reflection-engine.js:130-147` (`makeInsight` uses `computeConfidence`), `test.js:327` (test accepts `Moderate`).
- **What is wrong:** confidence grows with supporting entry count, so an insight whose entire message is "this evidence is thin" can claim Moderate confidence. That is backwards and undercuts the honesty contract; the test currently codifies it.
- **Repro:** sparse 2-entry year → thin-evidence insight has `confidence: 'Moderate'`.
- **Smallest fix:** in `makeInsight`, when `type === 'thin-evidence'`, force `confidence: 'Thin Evidence'` and cap `confidenceScore` (e.g., `Math.min(score, 0.2)`); update `test.js:327` to require `'Thin Evidence'`.

### M10. The built-in follow-up "Where is my evidence thin?" falls back instead of matching thin-evidence

- **Files/lines:** `src/qa-engine.js:292` (intent patterns), `src/qa-engine.js:702` (`buildFollowUps` emits the phrase).
- **What is wrong:** the thin-evidence patterns are `/thin evidence/`, `/gap/`, `/missing/`, `/no data/`, `/enough evidence/`, `/reliable/`; the reversed phrase matches none.
- **Repro:** `matchIntent('Where is my evidence thin?')` → `{ intent: 'fallback', ... }`.
- **Smallest fix:** add `/evidence\s+(is\s+)?thin/` (or `/thin|sparse|coverage/`) to the thin-evidence patterns.

### M11. Privacy summary counts only the explicit `private` flag

- **File/line:** `src/qa-engine.js:606-617` (`case 'privacy'`, `:607`).
- **What is wrong:** entries made private by privacy tags, keywords, or IDs are counted as public, so the answer can understate what will be redacted.
- **Smallest fix:** import `isEntryPrivate` from `./security.js` and use `entries.filter((e) => isEntryPrivate(e, ctx.privacy || {}))` (the context already carries `privacy` from `app.js`).

### M12. Gemini-enhanced answers keep the offline evidence list, and the badge claims "evidence-cited" without verifying citations

- **Files/lines:** `src/ai.js:198-220` (`askQuestion` spreads `...offline` then replaces only `answer`), `src/ui-renderers.js:451-458` (`answerModeLabel`) and `:468`.
- **What is wrong:** the displayed evidence chips/IDs can cite private entries even though the Gemini digest excluded them, and the Gemini text may contain no citation at all while the UI says "Gemini enhanced · evidence-cited".
- **Smallest fix:** only show the "evidence-cited" label when the Gemini answer contains a cited `ev-\d{3}` ID (otherwise "Gemini enhanced · unverified citations"), and rebuild `evidenceIds`/`evidence` from IDs actually cited in the Gemini answer.

### M13. Re-rendering destroys keyboard focus, and large interactive lists are aria-live regions

- **Files/lines:** `app.js:270-285` (`onChallenge` re-renders the whole challenge list), `app.js:214-236` (entry toggle re-render), `src/ui-renderers.js:563` (`renderChallengeList`), `index.html:148,178,208,216,301` (aria-live on large lists/answer/preview).
- **What is wrong:** the clicked button/input is removed from the DOM, so focus falls back to `<body>` after every action; the same lists also announce their entire contents on each change, producing very noisy screen-reader output.
- **Smallest fix:** remove `aria-live` from the large lists and rely on the single `#live-region` announcements already made by `app.js`; after a re-render, restore focus to the equivalent control (e.g., `document.querySelector('[data-challenge-action][data-insight-id="…"]')?.focus()`), or add `tabindex="-1"` to the answer region and focus it after asking.

### M14. Tab announcements read the `aria-hidden` step number

- **File/lines:** `src/ui-accessibility.js:46-52` (`tabLabel`), used by `activateTab` (`:100-102`).
- **What is wrong:** `tab.textContent` includes the `<span class="tab__step" aria-hidden="true">1</span>`, so the live region says "1 Import & Privacy tab selected, 1 of 5."
- **Smallest fix:** derive the label from `tab.getAttribute('aria-label')` or strip the step text: `tab.textContent.replace(step?.textContent || '', '').trim()` (with the step queried as `.tab__step`).

### M15. Concurrent Q&A requests corrupt the thread

- **File/lines:** `app.js:255-268` (`onAsk`, `:259` append placeholder, `:265` `slice(0, -1)`).
- **What is wrong:** each in-flight request assumes its placeholder is the last element. With two questions pending, the first resolution removes the second placeholder and the final thread can contain a stuck "Searching your evidence…" turn plus the wrong answer. An ingest finishing mid-request has the same effect.
- **Smallest fix:** give each turn a unique key and replace by key (`state.qaThread.map(t => t.key === key ? { question, result } : t)`), or disable `#qa-submit` while a request is pending.

---

## MINOR

### N1. Duplicate element-cache key

- **File/line:** `src/ui-events.js:62-63` (`planGuards` and `planGuardrails` both map to `plan-guardrails`).
- **What is wrong:** dead duplicate entry; only `planGuardrails` is consumed.
- **Smallest fix:** delete `planGuards`.

### N2. Debounced handler wired to a function that does not exist

- **File/lines:** `src/ui-events.js:383,386` (`onQuestionDebounced` calls `onQuestionInput`), `app.js:161-394` (no `onQuestionInput` handler).
- **What is wrong:** the debounce runs and `call()` silently no-ops on every keystroke in the question field.
- **Smallest fix:** remove the debounce wiring, or implement `onQuestionInput` in `app.js` (e.g., to update a character hint).

### N3. Persisted-but-unused state and cached elements

- **File/lines:** `app.js:22-26` (`rawRows`, `datasetLabel`, `insights`), `app.js:49-55` (`persist`), `app.js:396-414` (`restoreWorkspace`), `src/ui-events.js:19-82` (`tabImport`, `panelImport`, `liveRegion`, `qaSubmit`).
- **What is wrong:** `insights` are immediately recomputed on restore, `datasetLabel` is never displayed, `rawRows` are never read after restore, and several cached elements are unused.
- **Smallest fix:** drop the unused fields/elements, or render `datasetLabel` in the header and use `rawRows` for re-export.

### N4. Test gaps and self-masking assertions

- **File/lines:** `test.js:327`, `test.js:641`, `test.js` (whole file).
- **What is wrong:** the thin-evidence test accepts `Moderate` (masks M9); `process.env.TEST_AI_KEY` is never set or used; `app.js`, `ui-renderers.js`, and `ui-accessibility.js` have no automated coverage, so UI wiring bugs (M4, M5, M7, M13, M14) are invisible to `node test.js`.
- **Smallest fix:** tighten `:327` to `'Thin Evidence'`, delete the dead env branch, and add a minimal DOM stub or exported pure helpers to test the renderers' text/attribute output.

### N5. Linter blind spots

- **File/lines:** `scripts/lint.js:45-52` (`stripCommentsAndStrings`), `:67-71` (`no-unsanitized-innerhtml`), `:18` (`SCAN_EXTENSIONS`).
- **What is wrong:** line comments are stripped before strings, so a `//` inside a string can hide the rest of that line from checks; the innerHTML rule is line-based, so a multi-line assignment evades it; `security.js` is fully exempt; `.html`/`.css` (inline scripts/keys) are not scanned.
- **Smallest fix:** strip strings before line comments, check the raw source for `.innerHTML`/`.outerHTML` assignments rather than single lines, and add `index.html` to a simple inline-script/hardcoded-key scan.

### N6. Meta CSP cannot enforce `frame-ancestors`, and it disagrees with the deployed header

- **File/lines:** `index.html:8`, `vercel.json:16`.
- **What is wrong:** `frame-ancestors` is ignored in a `<meta>` policy (header-only directive), and the meta uses `style-src 'self'` while the Vercel header allows `'unsafe-inline'`.
- **Smallest fix:** drop `frame-ancestors` from the meta (the header covers it) and align the `style-src` values in both places.

### N7. Restore and persist failures are silent, and restoring drops saved privacy/plan when entries are empty

- **File/lines:** `app.js:49-55` (`persist` ignores the result), `app.js:396-414` (`restoreWorkspace` returns early when `entries.length === 0`).
- **What is wrong:** storage errors (quota/unavailable) are invisible; a workspace with saved privacy rules or a plan but zero entries is discarded; corrupt stored JSON is ignored with no feedback.
- **Smallest fix:** surface `saveWorkspace`/`loadWorkspace` errors in `#import-feedback`, and restore `privacy`/`plan` even when `entries` is empty.

### N8. Dead code block in reflection

- **File/lines:** `src/reflection-engine.js:464-467` (`idStarts` block).
- **What is wrong:** it computes a value then does nothing (only a comment).
- **Smallest fix:** delete the block.

### N9. No-op story filter and an audit field that is never shown

- **File/lines:** `src/story-engine.js:367-370` (`finalInsights` filter calls `applyKeywordRedaction(..., [])`), `src/story-engine.js:424` (`excludedDisagreed`), `src/ui-renderers.js:835-861` (`renderStoryAudit`).
- **What is wrong:** the filter can never fail (empty keyword list), and the Disagree exclusion count is computed but absent from the audit label and the badge row.
- **Smallest fix:** remove the no-op filter, and include `excludedDisagreed` in `auditLabel` and as a badge.

### N10. CSS dead rules, missing Q&A thread styles, and no narrow-screen entry layout

- **File/lines:** `styles.css:646` (`.badge--thin-evidence`), `:682-699` (`.badge--action`), `:902` (`.insight-card__challenge`), `.qa-turn` (absent), `.entry-row` (`:712-726`, no media query).
- **What is wrong:** three selectors are never emitted by the renderers; `renderQAThread` emits `.qa-turn`/`.qa-turn__question` with no spacing styles; the three-column entry row can squeeze badly on phones.
- **Smallest fix:** delete the dead rules, add a small `.qa-turn { margin-bottom: … }` rule, and add a `@media (max-width: 600px)` rule stacking `.entry-row` to one column.

### N11. `aria-label` on generic `div`s is ignored

- **File/lines:** `index.html:24` (`.site-header__actions`), `index.html:206` (`#qa-suggestions`).
- **What is wrong:** `aria-label` is not supported on a generic element without a role, so assistive tech ignores it.
- **Smallest fix:** add `role="group"` to both containers (the tablist and demo-loader already have proper roles).

### N12. AI connector hardening

- **File/lines:** `src/ai.js:34-41` (`setApiKey`), `src/ai.js:260-273` (`polishStory`), `app.js:12` (only `askQuestion` is imported).
- **What is wrong:** any 8-character string is accepted as a key; `polishStory` returns Gemini text without re-running `verifyStoryPrivacy`; `enhanceReflectionNarrative`, `polishStory`, and `resolveWithAIStatus` are never wired into the app, so "hybrid" only applies to Q&A.
- **Smallest fix:** validate the key shape (e.g., `/^[A-Za-z0-9_-]{20,}$/`), run the polished markdown through the story privacy verifier before returning it, and either wire the enhancement functions to UI actions or document them as library-only.

### N13. `renderAnswerHTML` emits unbalanced paragraph markup

- **File/line:** `src/qa-engine.js:726-728`.
- **What is wrong:** `escapeHTML(answer).replace(/\n{2,}/g, '</p><p>')` starts with text and ends with text, never opening the first `<p>` or closing the last.
- **Smallest fix:** `return '<p>' + escapeHTML(answer).replace(/\n{2,}/g, '</p><p>') + '</p>';` (or split paragraphs and wrap each).

### N14. `sanitizeURL` accepts protocol-relative URLs while claiming to allow relative paths only

- **File/lines:** `src/security.js:96-102`.
- **What is wrong:** `//evil.com` matches the `^(\/|…)` branch and is returned as-is, which the browser resolves as an external origin.
- **Smallest fix:** reject values starting with `//` before the relative branch (or require a single leading `/` not followed by `/`).

### N15. Ingestion edge cases

- **File/lines:** `src/ingestion-engine.js:705-748` (`parseInput`), `:159-226` (`normalizeDate`), `:236-247` (`buildDateParts`), `:654-680` (`detectFormat`).
- **What is wrong:** the array-input path returns before the `MAX_ENTRIES` check; a BOM-prefixed JSON paste is not detected as JSON; date forms without a year (e.g., `Feb 3`) are dropped; impossible days (e.g., `2024-02-30`) are silently clamped to the 29th.
- **Smallest fix:** apply the entry cap in the array branch too, strip BOM in `detectFormat`, accept `Month D` using `defaultYear`, and either reject or warn on out-of-range days.

### N16. Year drift between the import control and the active story year

- **File/lines:** `app.js:174-186` (`onIngest` sets `state.year` then `applyIngest` overwrites it from the entries), `app.js:146-147`.
- **What is wrong:** the "Default year" input can say 2025 while `state.year` (used for the story) is 2024, or vice versa.
- **Smallest fix:** after ingest, write `state.year` back into `#import-year` (as `onDemo` already does).

### N17. Dialog focus target and announcement timing

- **File/lines:** `src/ui-accessibility.js:388-397` (`openDialog`), `:261-273` (`announce`).
- **What is wrong:** `querySelector('input, button, select, textarea')` returns the close button (it appears first in DOM order), not the key field (`app.js:363-366` compensates by focusing the input again). `announce` clears and sets text synchronously; some screen readers miss the second identical message.
- **Smallest fix:** prefer `dialog.querySelector('input, textarea, select')` before buttons; announce via `requestAnimationFrame`/`setTimeout(…, 0)` and keep a small rotating suffix to make repeated messages distinct.

### N18. Heading order inside the story preview

- **File/lines:** `index.html:301` (`#story-preview`), `src/story-engine.js:239-241` (story emits an `<h1>`), `index.html:299-300` (card heading is `<h3>`).
- **What is wrong:** the page already has an `<h1>` and the preview injects another `<h1>` after an `<h3>`, producing a heading-order jump for screen-reader navigation.
- **Smallest fix:** in the printable card, render the story title as `<h2>` (or keep `<h1>` but expose the preview as a labelled standalone `role="region"`), and ensure the inner section headings shift down accordingly.
