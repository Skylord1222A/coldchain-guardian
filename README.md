# ColdChain Guardian

Deterministic cold-chain excursion triage for vaccines, insulin, and chilled food — built for **LabLab Agent Stack 48 · Track 1 · Specialized AI Agents** (solo).

ColdChain Guardian reads a shipment's product profile and timestamped logger readings, applies the storage rules in code, and returns **KEEP**, **QUARANTINE**, **DISCARD**, or **NEEDS REVIEW** with exact evidence. A language model (optional) only rewrites that finished result in plain language; it cannot change the verdict, confidence, or thresholds. **The engine never returns KEEP when the logger data is missing or unverifiable.**

> **All built-in shipments are simulated demo data.** They are not real patient, product, or shipment data. The report and UI label this explicitly.

## Quick start

Requires Node.js 20 or newer. No dependencies to install.

```bash
npm start          # http://127.0.0.1:4780  (PORT env var overrides)
npm test           # 35 tests, node:test
npm run evaluate   # deterministic CLI report (add -- --json for full JSON)
```

The Gemini key is optional:

```bash
GEMINI_API_KEY=... npm start
```

Without a key, every verdict still works and the explanation panel is clearly labeled as a deterministic template fallback. The key is read only from the server environment, sent only in the `x-goog-api-key` header, and never exposed to the browser or logged. `.env` files are gitignored; use the shell or your own secret manager.

## Demo: three shipments in one click

Open the UI, click **Evaluate all 3 shipments** (or run one scenario card):

| Scenario | What the logger shows | Verdict | Why |
| --- | --- | --- | --- |
| Clean vaccine | 49 readings, every interval inside 2–8°C, peak 5.5°C | **KEEP** (100%) | Complete, in-range data with full confidence |
| Insulin heat excursion | Spike to 14°C from 10:00–13:00 UTC (180 forward-held minutes) | **QUARANTINE** (100%) | Excursion exceeds the 30-minute allowance; evidence shows when, how hot, how long |
| Chilled-food logger gap | 300-minute (5 h) gap, otherwise in range | **NEEDS REVIEW** (65%) | Gap segments are unverifiable, so KEEP is impossible |

Each report shows the verdict, confidence, rationale, recommended next step, a temperature timeline with the allowed range marked, an evidence timeline, an excursion summary, the shipment record, the explanation, and the full machine-readable JSON.

## How it decides

All rules live in deterministic code (`lib/rules.js`); the LLM never computes them.

1. **Validate the input** — profile thresholds, timestamp parseability, numeric temperatures, sensor faults, duplicate timestamps, expected logger coverage, and per-interval gaps.
2. **Measure the excursion** — out-of-range time is forward-held between readings (each usable reading counts until the next usable reading), with peak/low temperature, freeze time, and logger gaps. Intervals longer than the profile's `maxGapMinutes` are excluded and flagged rather than guessed.
3. **Apply the fail-closed order**:
   - invalid/missing product profile → **NEEDS REVIEW** (confidence 0)
   - proven discard condition → **DISCARD** (even when logger gaps also exist)
   - data quality problems or confidence below 80 → **NEEDS REVIEW**
   - proven excursion beyond the allowance → **QUARANTINE**
   - everything usable, in range, confidence ≥ 80 → **KEEP**

Confidence starts at 100 and is reduced by penalties: logger gap −35 (plus up to −10 extra), missing start/end coverage −25 each, sensor fault −30, duplicate timestamp −20, invalid measurement window −30, no readings −100. KEEP requires `dataQuality.ok` and confidence ≥ 80.

Profiles (`data/fixtures.js`) define allowed min/max °C, max excursion minutes, discard excursion minutes and discard peak, freeze threshold and limits, max gap, and expected interval.

## Architecture

```
server.js              dependency-free node:http server, API routes, security headers, static serving
lib/rules.js           deterministic evaluation engine (verdict, confidence, excursion, evidence)
lib/explanation.js     Gemini generateContent call + deterministic template fallback
lib/wellknown.js       optional Wellknown discovery client (read-only, timeboxed)
data/fixtures.js       simulated shipments + product profiles
public/index.html      single-page UI
public/app.js          fetch/render logic, SVG timeline chart, tabbed reports
public/styles.css      visual system
scripts/evaluate.js    CLI report over the built-in fixtures
test/*.test.js         node:test suites (engine, explanation, Wellknown, HTTP server)
```

API: `GET /api/health`, `GET /api/shipments`, `GET /api/shipments/:id`, `POST /api/evaluate` (`{"shipmentId":"..."}`), `GET /api/wellknown/related`. Errors are structured JSON with proper status codes (400/404/405/413).

## Optional: Best Use of Wellknown

The UI includes a clearly optional, read-only discovery panel that calls Wellknown's documented anonymous search API (`https://wellknown.network/api/v1/search`, docs at `https://wellknown.network/docs/api`) for temperature-sensor monitoring MCP tools. It is never used to compute a verdict, works without any credentials, times out gracefully, retries on the next click after a failure (only successful responses are cached), and the core demo is fully functional offline. It is included as a genuine, documented integration rather than a contrived dependency.

## Gemini explanation layer

If `GEMINI_API_KEY` is set, `lib/explanation.js` sends the already-computed verdict, confidence, thresholds, and evidence to Gemini (`gemini-flash-latest` by default; `GEMINI_MODEL` overrides) with instructions not to re-derive or alter the result. On missing key, timeout (15 s), HTTP error, or empty output, the server returns the deterministic template explanation with a safe reason. The verdict is identical with or without AI.

## Tests

`npm test` runs 35 tests with the built-in `node:test` runner: **35 passed / 0 failed, 0 skipped**. Coverage includes the three demo verdicts, six fail-closed data-quality variants, freeze and discard rules, discard-overrides-gap behavior, invalid profiles, KEEP invariants, determinism and input immutability, Gemini success/failure/fallback and key-leak checks, Wellknown success/failure/normalization/caching, and HTTP behavior (validation, method handling, oversized bodies, static traversal, security headers).

## Honest limits

- ColdChain Guardian applies **the product profile it is given**. It is a triage aid, not a regulatory decision system.
- It **does not replace a pharmacist's or quality lead's** release decision, and it gives no medical advice.
- Out-of-range time between readings is forward-held; unlogged time is unverifiable and always prevents KEEP.
- The built-in data is **simulated**. The UI and reports label it MOCK / SIMULATED DEMO DATA; do not treat it as real shipment evidence.