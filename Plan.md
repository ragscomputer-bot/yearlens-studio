# YearLens Studio — Architecture & Implementation Plan

## 1. Mission & Scoring Priorities
Build a GenAI-powered assistant that turns a person's or team's year into an honest, evidence-backed reflection, interactive Q&A, realistic next-year plan, and privacy-safe shareable story.

- **HIGH IMPACT**: Code Quality (modular ES2022, JSDoc, low complexity) & Problem Alignment (100% cohesive end-to-end workflows).
- **MEDIUM IMPACT**: Security (zero XSS, CSP, memory-only Gemini API key) & Efficiency (debounced DOM updates, zero external dependencies, repo strictly < 1 MB).
- **LOW / TIE-BREAKER**: Automated Tests (`node test.js` passing 100%) & Accessibility (WCAG 2.1 AA, WAI-ARIA tabs/disclosures).

## 2. Tech Stack & Constraints
- **Frontend**: Pure Vanilla JavaScript (ES2022 native modules, `"type": "module"`), Semantic HTML5, Modern CSS3 (CSS variables, responsive grid/flex).
- **Dependencies**: ZERO external npm packages (keeps repo < 200 KB).
- **AI Engine**: Hybrid Orchestration
  - *Offline-First Heuristic Engine*: Deterministic pattern/evidence analysis with zero API key needed (ensures evaluators can test every flow immediately).
  - *Live Gemini API Connector (Optional)*: Key stored strictly in page memory (never in `localStorage`/`sessionStorage`), powers dynamic Q&A, deeper pattern synthesis, and story rewriting.

## 3. Core Functional Workflows (Connected End-to-End)
1. **Messy Multi-Source Ingestion & Privacy Tagging**:
   - Accept pasted text (journal notes, retrospectives, project logs, CSV/TSV) or uploaded files (`.csv`, `.json`, `.txt`, `.md`).
   - Normalize dates/months, categories, sentiment/energy signals, numeric values (expenses/hours), and tags.
   - **Privacy Controls**: Users can mark any entry, tag, or keyword as **Private**. Private items stay available for personal reflection if desired, or are strictly stripped from the **Shareable Story**.
   - **Evidence Traceability & Data Gap Flagging**: Every entry gets a unique ID (`ev-001`, etc.). Months or categories with sparse data trigger explicit **"Thin Evidence"** badges.
2. **Honest Reflection Engine (Patterns, Turning Points & Blind Spots)**:
   - Uncover recurring patterns, peak/drain months, major turning points, and blind spots (e.g., goals started vs. abandoned, over-indexed effort with low satisfaction).
   - **Evidence-Linked Insights**: Every claim cites specific entry IDs and dates, plus a plain admission whenever evidence is thin.
3. **Interactive Year Q&A + Challenge / Reshape Mode**:
   - Users can ask freeform questions (e.g., *"Which months drained me most, and why?"*, *"Where did I spend most energy with least return?"*).
   - Users can **Challenge / Reshape** any conclusion (mark as *"Disagree"*, *"Add Context"*, or *"Adjust Weight"*), which immediately updates the synthesis and next-year plan.
4. **Realistic Year-Ahead Action Planner**:
   - Converts validated insights (and user challenges) into a realistic, paced plan (Keep / Stop / Start / Experiments) with quarterly milestones and effort limits.
5. **Privacy-Safe Shareable Year-in-Review Story**:
   - Generates a clean, formatted, shareable story (copyable Markdown / printable HTML card) that **strictly redacts/excludes** everything marked Private, with a live "Redaction Audit" count showing how many private items were removed.

## 4. Modular File Structure
- `index.html` — Semantic layout, CSP meta tag, WAI-ARIA tabs (1. Import & Privacy → 2. Insights & Evidence → 3. Ask & Challenge → 4. Next-Year Plan → 5. Shareable Story).
- `styles.css` — Clean dark/light modern studio theme, responsive layout, print styles for the story.
- `src/constants.js` — Categories, sentiment/energy lexicons, demo datasets (Personal Year + Team Year), prompt templates.
- `src/security.js` — `escapeHTML()`, `sanitizeNumber()`, `sanitizeString()`, `setSanitizedHTML()`, `generateSecureId()`, strict privacy redaction helpers.
- `src/ingestion-engine.js` — Parsers for CSV/TSV/JSON/Markdown/freeform notes, date normalization, monthly bucketing, evidence ID assignment, thin-evidence detector.
- `src/reflection-engine.js` — Pattern detection, turning points, blind spots, evidence linking, confidence scoring (`Strong` / `Moderate` / `Thin Evidence`).
- `src/qa-engine.js` — Offline intent-based Q&A matcher + conclusion challenge/reshape state updater.
- `src/planner-engine.js` — Generates Keep/Stop/Start & Q1–Q4 plan from accepted/reshaped insights.
- `src/story-engine.js` — Builds privacy-filtered Year-in-Review story (HTML card + Markdown export) with redaction verification.
- `src/ai.js` — Hybrid AI orchestrator (Heuristic fallback + optional memory-only Gemini API connector).
- `src/ui-accessibility.js` — WAI-ARIA tabs, disclosure toggles, keyboard nav, screen-reader live announcements.
- `src/ui-renderers.js` — Pure DOM renderers for all 5 workflow tabs.
- `src/ui-events.js` — Cached DOM elements & debounced event handlers.
- `src/storage.js` — `localStorage` persistence for workspace data (NEVER API keys) + JSON import/export.
- `src/index.js` — Public barrel export.
- `app.js` — Lean orchestrator (< 450 lines).
- `test.js` — Zero-dependency `node test.js` suite (10+ suites: security/XSS, parsing, thin-evidence honesty, privacy redaction, challenge/reshape, planner, story).
- `scripts/lint.js` — Static linter checking no `eval`, no raw `innerHTML` with unsanitized vars, no `localStorage` API key storage.
- `package.json` & `vercel.json` — Scripts (`test`, `lint`) and security headers.