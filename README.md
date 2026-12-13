# ColdChain Guardian

Deterministic cold-chain excursion triage for vaccines, insulin, and chilled food — built for **LabLab Agent Stack 48 · Track 1 · Specialized AI Agents** (solo).

ColdChain Guardian reads a shipment's product profile and timestamped logger readings, applies the storage rules in code, and returns **KEEP**, **QUARANTINE**, **DISCARD**, or **NEEDS REVIEW** with exact evidence. It evaluates the four built-in demo shipments, or a logger CSV you upload or paste. A language model (optional) only rewrites that finished result in plain language; it cannot change the verdict, confidence, or thresholds. **The engine never returns KEEP when the logger data is missing, malformed, or unverifiable.**

> **All built-in shipments are simulated demo data.** They are not real patient, product, or shipment data. The report and UI label this explicitly.

## Quick start

Requires Node.js 20 or newer. No dependencies to install.

```bash
npm start          # http://127.0.0.1:4780  (PORT env var overrides)
npm test           # 70 tests, node:test
npm run evaluate   # deterministic CLI report (add -- --json for full JSON)
npm run tool:evaluate -- --input payload.json   # agent tool CLI (or pipe JSON on stdin)
npm run build:docs # regenerate docs/ static GitHub Pages build
```

Build the static demo with `npm run build:docs`, then open `docs/index.html` through any static file server (for example `npx serve docs`). Opening it via `file://` will not work because browsers block module imports from local files.

The Gemini key is optional:

```bash
GEMINI_API_KEY=... npm start
```

Without a key, every verdict still works and the explanation panel is clearly labeled as a deterministic template fallback. The key is read only from the server environment, sent only in the `x-goog-api-key` header, and never exposed to the browser or logged. `.env` files are gitignored; use the shell or your own secret manager.

## Demo: four shipments in one click

Open the UI, click **Evaluate all 4 shipments** (or run one scenario card):

| Scenario | What the logger shows | Verdict | Why |
| --- | --- | --- | --- |
| Clean vaccine | 49 readings, every interval inside 2–8°C, peak 5.5°C | **KEEP** (100%) | Complete, in-range data with full confidence |
| Insulin heat excursion | Spike to 14°C from 10:00–13:00 UTC (180 forward-held minutes) | **QUARANTINE** (100%) | Excursion exceeds the 30-minute allowance; evidence shows when, how hot, how long |
| Chilled-food logger gap | 300-minute (5 h) gap, otherwise in range | **NEEDS REVIEW** (65%) | Gap segments are unverifiable, so KEEP is impossible |
| Chilled-food severe excursion | 15°C from 06:00–12:00 UTC (360 forward-held minutes) | **DISCARD** (100%) | Exceeds both the 3 h discard time and the 12°C discard peak |

Each report shows the verdict, confidence, rationale, recommended next step, a temperature timeline with the allowed range marked, an evidence timeline, an excursion summary, the shipment record, the explanation, and the full machine-readable JSON.

## Bring your own logger data

Use the **Upload or paste a logger CSV** form in the UI and pick a product profile (vaccine 2–8°C, insulin 2–8°C, or chilled food 0–4°C). Uploads go through `POST /api/evaluate-csv` and the **same `lib/rules.js` engine** as the built-in scenarios.

CSV format:

- A header row with timestamp and temperature columns. Accepted aliases: `timestamp` / `time` / `datetime` / `t` / `logged_at`, and `tempC` / `temp_c` / `temp` / `temperature` / `celsius`.
- `timestamp` must be ISO 8601 with a timezone (`2026-12-08T06:00:00Z` or `+02:00`). Naive timestamps are rejected.
- `tempC` must be a plain finite number. Quoted fields, BOM, CRLF, blank lines, and extra columns are tolerated.
- Limits: 5,000 data rows and 200,000 CSV characters.

Malformed input (empty file, missing header, bad timestamp, non-numeric temperature, short row, unknown profile, oversized payload) fails closed with a 400/413 structured error that names the row and problem. **No report and no verdict are produced**, so bad input can never become a KEEP. Uploaded reports are labelled **UPLOADED LOGGER DATA**, not simulated demo data.

Three sample files matching the demo shipments are downloadable from the UI or `/samples/`: `clean-vaccine.csv`, `excursion-insulin.csv`, and `gap-chilled-food.csv`.

## Batch triage

After any evaluations, the batch view sorts every loaded shipment most severe first: **DISCARD → QUARANTINE → NEEDS REVIEW → KEEP**, with confidence and label tie-breaks, verdict counts, and a one-line key evidence summary per row. It contains no invented financial or monetary values.

## Call it as an agent tool (`evaluate_shipment`)

Another AI agent can call ColdChain Guardian as a tool. The MCP-style definition lives at [`mcp/evaluate_shipment.tool.json`](mcp/evaluate_shipment.tool.json) and is served verbatim by the Node demo:

- `GET /api/tool/evaluate_shipment` — tool definition (name, description, JSON Schema input/output, read-only annotation).
- `POST /api/tool/evaluate_shipment` — takes one input object and returns the full verdict report.
- CLI — `node scripts/evaluate-shipment.js --input payload.json` (or `npm run tool:evaluate`) reads JSON from a file or stdin.

Input: supply **exactly one** of `readings` (`[{ "t": "...", "tempC": 4.1 }]`) or `csvText`, plus either a built-in `profileId` or an inline `profile` object whose fields override the built-in profile. Optional `label`, `expectedStart`, and `expectedEnd`. The response adds `tool`, `toolVersion`, and `engineVersion` to the normal report.

Worked example (real output from this repository):

```bash
cat > /tmp/payload.json <<'JSON'
{
  "profileId": "vaccine-2-8",
  "label": "README example shipment",
  "csvText": "timestamp,tempC\n2026-12-08T00:00:00Z,4.1\n2026-12-08T00:30:00Z,4.4\n2026-12-08T01:00:00Z,5.0"
}
JSON
node scripts/evaluate-shipment.js --input /tmp/payload.json
```

```json
{
  "tool": "evaluate_shipment",
  "toolVersion": "1.0.0",
  "engineVersion": "1.0.0",
  "dataMode": "upload",
  "dataLabel": "UPLOADED LOGGER DATA",
  "verdict": "KEEP",
  "confidence": 100,
  "rationale": "All 3 usable readings stayed within 2–8°C, with no gaps, sensor faults, or missing coverage.",
  "recommendedNextStep": "Release the shipment. Retain the logger file and this report in the quality record.",
  "excursion": { "totalMinutes": 0, "highMinutes": 0, "lowMinutes": 0, "freezeMinutes": 0, "peakC": 5, "minC": 4.1 },
  "dataQuality": { "ok": true, "issues": [], "readingCount": 3, "expectedReadingCount": 3, "gapMinutes": 0, "duplicateCount": 0, "faults": 0 }
}
```

The real response also includes the resolved profile, full evidence list, coverage window, and normalized readings. Malformed CSV returns `400 BAD_CSV` with `csvCode` and `row`; the CLI prints that error as JSON on stderr and exits 2 — **no verdict is produced**. An invalid profile (for example min ≥ max, or an allowance above the discard threshold) does not throw; it fails closed to **NEEDS REVIEW** with confidence 0 and an `invalid_profile` issue.

## Downloadable verdict reports

Every evaluated shipment in the server UI has two one-click exports, both generated locally in the browser:

- **Download evidence JSON** — a self-contained pack with schema `coldchain-guardian/evidence-pack/v1`, a generation timestamp, tool identity/engine version, and the full verdict report. Suitable for an audit trail or another agent.
- **Download printable report** — a standalone HTML document with inline print CSS and no scripts or external requests; use the browser's print dialog to save as PDF. It includes the verdict, confidence, rationale, next step, metadata, excursion summary, evidence list, and the simulated/uploaded data disclaimer.

The static GitHub Pages demo offers the same two exports using `docs/report.js` and the browser Blob API. Filenames are derived from the shipment identifier and sanitized.

## Profile editor (same rules, live recompute)

The UI includes a profile editor: choose a built-in shipment, then adjust allowed min/max °C, excursion allowance, discard-after minutes, or discard peak °C. Inputs start at the shipment's current profile values; each edit recomputes the verdict with the **same rules module** (debounced), and a reset button restores the defaults.

- Server UI: `POST /api/evaluate` with a `profile` override and `explanationMode: "template"`, so live edits never call Gemini.
- Static demo: evaluated entirely in the browser with `docs/rules.js`.
- Invalid edits — blank, min ≥ max, or an excursion allowance above the discard threshold — fail closed to **NEEDS REVIEW** (confidence 0, `invalid_profile`) instead of being silently accepted.
- The editor covers built-in shipments; uploaded CSVs use the profile selected in the intake form.

## How it decides

All rules live in deterministic code (`lib/rules.js`); the LLM never computes them.

1. **Validate the input** — profile thresholds, timestamp parseability, numeric temperatures, sensor faults, duplicate timestamps, expected logger coverage, and per-interval gaps.
2. **Measure the excursion** — out-of-range time is forward-held between readings (each usable reading counts until the next usable reading), with peak/low temperature, freeze time, and logger gaps. Intervals longer than the profile's `maxGapMinutes` are excluded and flagged rather than guessed.
3. **Apply the fail-closed order**:
   - malformed or empty input → rejected before evaluation (HTTP 400/413, no verdict)
   - invalid/missing product profile → **NEEDS REVIEW** (confidence 0)
   - proven discard condition → **DISCARD** (even when logger gaps also exist)
   - data quality problems or confidence below 80 → **NEEDS REVIEW**
   - proven excursion beyond the allowance → **QUARANTINE**
   - everything usable, in range, confidence ≥ 80 → **KEEP**

### Verdict meanings

- **KEEP** — data is complete enough, confidence ≥ 80%, and every reading is inside the profile's allowed range.
- **QUARANTINE** — a real excursion or freeze is proven; hold the product for pharmacist or quality-lead review.
- **DISCARD** — recorded evidence meets a discard condition (time beyond range or peak temperature), so the batch should not be released.
- **NEEDS REVIEW** — data is incomplete, unverifiable, or confidence is below 80%. This is the fail-closed answer, never a silent pass.

Confidence starts at 100 and is reduced by penalties: logger gap −35 (plus up to −10 extra), missing start/end coverage −25 each, sensor fault −30, duplicate timestamp −20, invalid measurement window −30, no readings −100. KEEP requires `dataQuality.ok` and confidence ≥ 80.

Profiles (`data/fixtures.js`) define allowed min/max °C, max excursion minutes, discard excursion minutes and discard peak, freeze threshold and limits, max gap, and expected interval.

## Architecture

```
server.js              dependency-free node:http server, API routes, security headers, static serving
lib/rules.js           deterministic evaluation engine (verdict, confidence, excursion, evidence)
lib/csv.js             strict logger CSV parser/serializer with row-numbered errors
lib/explanation.js     Gemini generateContent call + deterministic template fallback
lib/wellknown.js       optional Wellknown discovery client (read-only, timeboxed)
lib/tool.js            evaluate_shipment tool definition, profile merge, input validation
data/fixtures.js       simulated shipments + product profiles
mcp/evaluate_shipment.tool.json   MCP-style tool definition served to agents
public/index.html      single-page UI
public/app.js          fetch/render logic, CSV intake, batch table, SVG timeline, tabbed reports
public/batch.js        severity sorting, summary counts, key evidence text
public/report.js       evidence-pack JSON + printable HTML report builders
public/profile-editor.js  editable profile fields and fail-closed profile builder
public/styles.css      visual system
docs/                  generated static GitHub Pages demo (same rules, browser-only)
scripts/build-docs.js  copies shared modules, samples, and styles into docs/
scripts/evaluate.js    CLI report over the built-in fixtures
scripts/evaluate-shipment.js   agent tool CLI (file or stdin JSON)
test/*.test.js         node:test suites (engine, CSV, batch, explanation, Wellknown, tool, reports, profile editor, server, docs build)
```

API: `GET /api/health`, `GET /api/shipments`, `GET /api/profiles`, `POST /api/evaluate` (`{"shipmentId":"..."}`, optional `profile` and `explanationMode`), `POST /api/evaluate-csv` (`{"profileId":"...","csvText":"..."}`), `GET|POST /api/tool/evaluate_shipment`, `GET /api/wellknown/related`, plus `/samples/*.csv`. Errors are structured JSON with proper status codes (400/404/405/413).

## Static GitHub Pages demo

`docs/` is a fully static build: no server, no Gemini key, no network calls for verdicts. The build script copies `lib/rules.js`, `lib/csv.js`, `lib/explanation.js`, `data/fixtures.js`, `public/batch.js`, `public/report.js`, `public/profile-editor.js`, and the styles/favicon byte-identically, generates the sample CSVs, and writes `.nojekyll`. It is labelled **STATIC GITHUB PAGES BUILD**, **STATIC DEMO · NO SERVER**, and **SAME RULES MODULE** in the UI.

In the static demo these work browser-only: all four verdicts, batch triage, CSV upload/paste, the profile editor with live recompute, and both report exports (Blob download). These are **server-only** and deliberately absent from the static page: the `evaluate_shipment` HTTP tool, Wellknown discovery, and Gemini explanations. The page says so explicitly and makes no network calls.

Live demo: **https://skylord1222a.github.io/coldchain-guardian/** (served by GitHub Pages from `main` / `/docs`).

## Optional: Best Use of Wellknown

The UI includes a read-only discovery panel that calls Wellknown's documented anonymous search API (`https://wellknown.network/api/v1/search`, docs at `https://wellknown.network/docs/api`) for temperature-sensor monitoring MCP tools. The panel now loads a result automatically on page start (with a **Refresh Wellknown** button) and renders it inline; if the API is unreachable it shows a clear unavailable message and the demo continues normally. A failure is not cached, so the next refresh can recover. It is never used to compute a verdict, needs no credentials, and the core demo is fully functional offline.

**Verified live:** on 2026-12-13, `GET /api/wellknown/related` returned `ok: true`, `total: 728`, and 5 normalized records for the query `temperature sensor monitoring`, all `kind: mcp_server` with `status: live` and protocol `mcp`:

| Record | Handle | Last observed (UTC) | Claim verified |
| --- | --- | --- | --- |
| Exit1 Uptime Monitoring | `exit1-uptime-monitoring` | 2026-12-12 14:25 | no |
| PingZen Uptime Monitoring | `pingzen-uptime-monitoring` | 2026-12-12 20:27 | no |
| Release Monitoring | `release-monitoring` | 2026-12-12 12:26 | no |
| agentcheck MCP server | `agentcheck` | 2026-12-13 00:24 | yes |
| Uk Flood Monitoring | `uk-flood-monitoring` | 2026-12-12 07:40 | no |

The panel renders these fields inline (name, handle, kind, summary, status, protocols, primary endpoint, last-observed time, claim-verified flag, record link). This is discovery metadata only and **never affects a verdict**. If the API is unreachable, the panel shows a clear unavailable message and the demo continues. The server endpoint is `GET /api/wellknown/related`; the static GitHub Pages demo omits this panel because it makes no network calls.

## Gemini explanation layer

If `GEMINI_API_KEY` is set, `lib/explanation.js` sends the already-computed verdict, confidence, thresholds, and evidence to Gemini (`gemini-flash-latest` by default; `GEMINI_MODEL` overrides) with instructions not to re-derive or alter the result. On missing key, timeout (15 s), HTTP error, or empty output, the server returns the deterministic template explanation with a safe reason. The verdict is identical with or without AI. The static `docs/` demo never calls Gemini and always uses the deterministic template.

## Tests

`npm test` runs 70 tests with the built-in `node:test` runner: **70 passed / 0 failed, 0 skipped** (exit code 0). Coverage includes the four demo verdicts, six fail-closed data-quality variants, freeze and discard rules, discard-overrides-gap behavior, invalid profiles, KEEP invariants, determinism and input immutability, CSV parsing success/malformed cases and sample round-trips, batch sorting/summary/evidence, Gemini success/failure/fallback and key-leak checks, Wellknown success/failure/normalization/caching, the served `evaluate_shipment` tool definition and readings/CSV/invalid/ambiguous inputs, CLI exit codes, evidence-pack and printable-report content including XSS escaping and filename sanitization, profile-editor defaults/live recompute/fail-closed behavior, HTTP behavior (validation, custom profile override, method handling, oversized bodies, static traversal, security headers), and static docs integrity/labels/module parity.

## Honest limits

- ColdChain Guardian applies **the product profile it is given**. It is a triage aid, not a regulatory decision system.
- It **does not replace a pharmacist's or quality lead's** release decision, and it gives no medical advice.
- Out-of-range time between readings is forward-held; unlogged time is unverifiable and always prevents KEEP.
- CSV values are trusted as supplied by the uploader. The engine validates format, ordering, coverage, and gaps, but it cannot verify that a logger file is authentic.
- The built-in data is **simulated**. The UI and reports label it MOCK / SIMULATED DEMO DATA; do not treat it as real shipment evidence. Uploaded CSVs are labelled UPLOADED LOGGER DATA and are not presented as validated records.
- Gemini and Wellknown are optional. Neither can change a verdict, confidence, or threshold.