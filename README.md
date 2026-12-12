# ColdChain Guardian

Deterministic cold-chain excursion triage for vaccines, insulin, and chilled food — built for **LabLab Agent Stack 48 · Track 1 · Specialized AI Agents** (solo).

ColdChain Guardian reads a shipment's product profile and timestamped logger readings, applies the storage rules in code, and returns **KEEP**, **QUARANTINE**, **DISCARD**, or **NEEDS REVIEW** with exact evidence. It evaluates the four built-in demo shipments, or a logger CSV you upload or paste. A language model (optional) only rewrites that finished result in plain language; it cannot change the verdict, confidence, or thresholds. **The engine never returns KEEP when the logger data is missing, malformed, or unverifiable.**

> **All built-in shipments are simulated demo data.** They are not real patient, product, or shipment data. The report and UI label this explicitly.

## Quick start

Requires Node.js 20 or newer. No dependencies to install.

```bash
npm start          # http://127.0.0.1:4780  (PORT env var overrides)
npm test           # 51 tests, node:test
npm run evaluate   # deterministic CLI report (add -- --json for full JSON)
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
data/fixtures.js       simulated shipments + product profiles
public/index.html      single-page UI
public/app.js          fetch/render logic, CSV intake, batch table, SVG timeline, tabbed reports
public/batch.js        severity sorting, summary counts, key evidence text
public/styles.css      visual system
docs/                  generated static GitHub Pages demo (same rules, browser-only)
scripts/build-docs.js  copies shared modules, samples, and styles into docs/
scripts/evaluate.js    CLI report over the built-in fixtures
test/*.test.js         node:test suites (engine, CSV, batch, explanation, Wellknown, server, docs build)
```

API: `GET /api/health`, `GET /api/shipments`, `GET /api/profiles`, `POST /api/evaluate` (`{"shipmentId":"..."}`), `POST /api/evaluate-csv` (`{"profileId":"...","csvText":"..."}`), `GET /api/wellknown/related`, plus `/samples/*.csv`. Errors are structured JSON with proper status codes (400/404/405/413).

## Static GitHub Pages demo

`docs/` is a fully static build: no server, no Gemini key, no network calls for verdicts. The build script copies `lib/rules.js`, `lib/csv.js`, `lib/explanation.js`, `data/fixtures.js`, and `public/batch.js` byte-identically, generates the sample CSVs, and writes `.nojekyll`. It is labelled **STATIC GITHUB PAGES BUILD**, **STATIC DEMO · NO SERVER**, and **SAME RULES MODULE** in the UI.

Expected URL: **https://skylord1222a.github.io/coldchain-guardian/** — **pending until GitHub Pages is enabled for `main` / `/docs`**.

## Optional: Best Use of Wellknown

The UI includes a clearly optional, read-only discovery panel that calls Wellknown's documented anonymous search API (`https://wellknown.network/api/v1/search`, docs at `https://wellknown.network/docs/api`) for temperature-sensor monitoring MCP tools. It is never used to compute a verdict, works without any credentials, times out gracefully, retries on the next click after a failure (only successful responses are cached), and the core demo is fully functional offline. It is included as a genuine, documented integration rather than a contrived dependency.

## Gemini explanation layer

If `GEMINI_API_KEY` is set, `lib/explanation.js` sends the already-computed verdict, confidence, thresholds, and evidence to Gemini (`gemini-flash-latest` by default; `GEMINI_MODEL` overrides) with instructions not to re-derive or alter the result. On missing key, timeout (15 s), HTTP error, or empty output, the server returns the deterministic template explanation with a safe reason. The verdict is identical with or without AI. The static `docs/` demo never calls Gemini and always uses the deterministic template.

## Tests

`npm test` runs 51 tests with the built-in `node:test` runner: **51 passed / 0 failed, 0 skipped**. Coverage includes the four demo verdicts, six fail-closed data-quality variants, freeze and discard rules, discard-overrides-gap behavior, invalid profiles, KEEP invariants, determinism and input immutability, CSV parsing success/malformed cases and sample round-trips, batch sorting/summary/evidence, Gemini success/failure/fallback and key-leak checks, Wellknown success/failure/normalization/caching, HTTP behavior (validation, method handling, oversized bodies, static traversal, security headers), and static docs integrity/labels/module parity.

## Honest limits

- ColdChain Guardian applies **the product profile it is given**. It is a triage aid, not a regulatory decision system.
- It **does not replace a pharmacist's or quality lead's** release decision, and it gives no medical advice.
- Out-of-range time between readings is forward-held; unlogged time is unverifiable and always prevents KEEP.
- CSV values are trusted as supplied by the uploader. The engine validates format, ordering, coverage, and gaps, but it cannot verify that a logger file is authentic.
- The built-in data is **simulated**. The UI and reports label it MOCK / SIMULATED DEMO DATA; do not treat it as real shipment evidence. Uploaded CSVs are labelled UPLOADED LOGGER DATA and are not presented as validated records.
- Gemini and Wellknown are optional. Neither can change a verdict, confidence, or threshold.