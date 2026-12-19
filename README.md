# YearLens Studio

**YearLens Studio** is a GenAI-powered Year-in-Review Assistant built for Hack2Skill Prompt Wars Raipur. It helps users ingest personal or team reflections, surface evidence-backed insights, ask follow-up questions, challenge conclusions, build an actionable plan for next year, and export a privacy-safe shareable story.

## Links

- **Live Demo:** https://sonic-pearl-b5n7ni4.tmp.now
- **GitHub Repository:** https://github.com/ragscomputer-bot/yearlens-studio

## Key Features

- **Zero dependencies:** Built with plain HTML, CSS, and ES2022 JavaScript (`type: "module"`).
- **Offline-first heuristic engine + optional Gemini API key:** Runs completely offline by default; optionally accepts a memory-only Gemini API key that is never persisted to storage or exported.
- **Evidence citations:** Insights and Q&A answers cite specific ingested evidence IDs (`ev-001`, …) with confidence labels (`Strong`, `Moderate`, `Thin Evidence`).
- **Thin Evidence honesty:** Detects missing/sparse months and empty datasets and explicitly admits gaps instead of fabricating insights.
- **Privacy-safe Shareable Story with Redaction Audit:** Strips private entries and keywords before generating Markdown/HTML cards, audits for leaks, and escapes output safely.
- **WAI-ARIA accessibility:** Semantic markup and accessible controls throughout the studio interface.

## Verification

- `node test.js` — **54 passed, 0 failed** across 10 suites
- `node scripts/lint.js` — **16 file(s) scanned, 0 violations**

## Run Locally

Requires Node.js `>=18.0.0`.

```bash
# Run tests and lint
npm test
npm run lint

# Serve the static site locally
npx serve .
```

You can also use any static file server (for example, `python3 -m http.server 8000`) and open `http://localhost:8000` in your browser.
