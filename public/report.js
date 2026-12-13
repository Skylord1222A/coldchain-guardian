export const EVIDENCE_PACK_SCHEMA = 'coldchain-guardian/evidence-pack/v1';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function durationText(minutes) {
  if (!Number.isFinite(minutes)) return 'n/a';
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
}

function safeFilePart(value) {
  return String(value ?? 'report')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80) || 'report';
}

export function buildEvidencePack(report, options = {}) {
  return {
    schema: EVIDENCE_PACK_SCHEMA,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    tool: {
      name: 'coldchain-guardian',
      purpose: 'deterministic cold-chain excursion triage',
      engineVersion: report?.engine?.version ?? null,
    },
    ...report,
  };
}

export function evidencePackJson(report, options = {}) {
  return `${JSON.stringify(buildEvidencePack(report, options), null, 2)}\n`;
}

export function reportFilename(report, extension) {
  const id = safeFilePart(report?.shipment?.id);
  const verdict = safeFilePart(report?.verdict ?? 'report');
  return `${id}-${verdict}-coldchain-report.${safeFilePart(extension)}`;
}

export function buildPrintableReportHtml(report, options = {}) {
  const shipment = report?.shipment ?? {};
  const profile = report?.profile ?? {};
  const excursion = report?.excursion ?? {};
  const dataQuality = report?.dataQuality ?? {};
  const evidence = Array.isArray(report?.evidence) ? report.evidence : [];
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const isUpload = report?.dataMode === 'upload';
  const dataLabel = report?.dataLabel ?? (isUpload ? 'UPLOADED LOGGER DATA' : 'UNVERIFIED DATA MODE');
  const range =
    Number.isFinite(profile.allowedMinC) && Number.isFinite(profile.allowedMaxC)
      ? `${profile.allowedMinC}–${profile.allowedMaxC}°C`
      : 'not available';

  const evidenceItems = evidence
    .map(
      (item) => `<li class="evidence">
        <strong>${escapeHtml(item.title ?? item.type ?? 'Evidence')}</strong>
        <span class="severity">${escapeHtml(item.severity ?? 'info')}</span>
        <p>${escapeHtml(item.message ?? '')}</p>
      </li>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ColdChain Guardian report · ${escapeHtml(report?.verdict ?? 'REPORT')} · ${escapeHtml(shipment.id ?? 'shipment')}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #17202a; background: #fff; }
  main { max-width: 860px; margin: 0 auto; }
  header { border-bottom: 3px solid #17202a; padding-bottom: 16px; margin-bottom: 20px; }
  h1 { margin: 0; font-size: 24px; }
  h2 { margin: 28px 0 8px; font-size: 17px; }
  p { margin: 6px 0; }
  .muted { color: #5c6b7a; font-size: 13px; }
  .banner { margin: 16px 0; padding: 10px 14px; border: 1px solid #b8c2cc; background: #f4f7f9; font-size: 13px; }
  .banner.upload { border-color: #2f6f9f; background: #eef6fc; }
  .verdict { display: inline-block; margin: 10px 0; padding: 8px 14px; border: 2px solid #17202a; font-size: 26px; font-weight: 700; letter-spacing: .04em; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin: 16px 0; }
  .meta div { border-bottom: 1px solid #e2e8ee; padding: 6px 0; }
  .meta span { display: block; color: #5c6b7a; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; }
  th, td { text-align: left; vertical-align: top; padding: 7px 8px; border-bottom: 1px solid #e2e8ee; }
  th { width: 42%; font-weight: 600; }
  ul { padding-left: 18px; }
  li.evidence { margin: 0 0 10px; }
  li.evidence .severity { margin-left: 8px; font-size: 11px; text-transform: uppercase; color: #5c6b7a; }
  footer { margin-top: 32px; border-top: 1px solid #cfd8e1; padding-top: 12px; color: #5c6b7a; font-size: 12px; }
  @media print {
    body { padding: 0; font-size: 12px; }
    main { max-width: none; }
    h2 { page-break-after: avoid; }
    li.evidence, table { page-break-inside: avoid; }
  }
</style>
</head>
<body>
<main>
  <header>
    <h1>ColdChain Guardian · verdict report</h1>
    <p class="muted">Deterministic cold-chain triage · engine v${escapeHtml(report?.engine?.version ?? 'unknown')} · generated ${escapeHtml(generatedAt)}</p>
  </header>

  <p class="banner${isUpload ? ' upload' : ''}"><strong>${escapeHtml(dataLabel)}</strong> · ${
    isUpload
      ? 'Evaluated as provided; verify the source file. Not simulated demo data.'
      : 'Simulated demo data. Not a real patient, product, or shipment.'
  }</p>

  <div class="verdict">${escapeHtml(report?.verdict ?? 'REPORT')}</div>
  <p><strong>Confidence:</strong> ${escapeHtml(report?.confidence ?? 'n/a')}% · 80% minimum for KEEP</p>
  <p><strong>Rationale:</strong> ${escapeHtml(report?.rationale ?? '')}</p>
  <p><strong>Recommended next step:</strong> ${escapeHtml(report?.recommendedNextStep ?? '')}</p>

  <div class="meta">
    <div><span>Shipment</span>${escapeHtml(shipment.label ?? 'Unknown')}</div>
    <div><span>Shipment ID</span>${escapeHtml(shipment.id ?? 'Unknown')}</div>
    <div><span>Product</span>${escapeHtml(shipment.productName ?? 'Unknown')}</div>
    <div><span>Lot</span>${escapeHtml(shipment.lot ?? 'Not provided')}</div>
    <div><span>Logger</span>${escapeHtml(shipment.loggerId ?? 'Unknown')}</div>
    <div><span>Profile</span>${escapeHtml(profile.name ?? 'Unknown')} · ${escapeHtml(range)}</div>
    <div><span>Window start</span>${escapeHtml(shipment.expectedStart ?? 'Not provided')}</div>
    <div><span>Window end</span>${escapeHtml(shipment.expectedEnd ?? 'Not provided')}</div>
  </div>

  <h2>Measured excursion</h2>
  <table>
    <tr><th>Total out of range</th><td>${escapeHtml(durationText(excursion.totalMinutes))}</td></tr>
    <tr><th>Above allowed maximum</th><td>${escapeHtml(durationText(excursion.highMinutes))}</td></tr>
    <tr><th>Below allowed minimum</th><td>${escapeHtml(durationText(excursion.lowMinutes))}</td></tr>
    <tr><th>Freeze exposure</th><td>${escapeHtml(durationText(excursion.freezeMinutes))}</td></tr>
    <tr><th>Peak / low reading</th><td>${escapeHtml(`${excursion.peakC ?? 'n/a'}°C / ${excursion.minC ?? 'n/a'}°C`)}</td></tr>
    <tr><th>Profile excursion allowance</th><td>${escapeHtml(durationText(profile.maxExcursionMinutes))}</td></tr>
    <tr><th>Discard thresholds</th><td>${escapeHtml(`${durationText(profile.discardExcursionMinutes)} out of range or peak above ${profile.discardPeakC ?? 'n/a'}°C`)}</td></tr>
    <tr><th>Usable readings</th><td>${escapeHtml(dataQuality.readingCount ?? 0)}</td></tr>
    <tr><th>Logger gap</th><td>${escapeHtml(durationText(dataQuality.gapMinutes))}</td></tr>
  </table>

  <h2>Evidence timeline</h2>
  <ul>${evidenceItems || '<li>No evidence items recorded.</li>'}</ul>

  <footer>
    <p>ColdChain Guardian applies the product profile it is given. It is a triage aid, not a regulatory decision system, and does not replace a pharmacist's or quality lead's release decision.</p>
    <p>Deterministic engine · out-of-range time is forward-held between usable readings · UTC.</p>
  </footer>
</main>
</body>
</html>
`;
}
