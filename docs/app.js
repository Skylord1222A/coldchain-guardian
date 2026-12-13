import { durationText, evaluateShipment } from './rules.js';
import { parseReadingsCsv } from './csv.js';
import { keyEvidenceText, sortReportsBySeverity, summarizeReports } from './batch.js';
import { buildTemplateExplanation } from './explanation.js';
import { evidencePackJson, buildPrintableReportHtml, reportFilename } from './report.js';
import {
  PROFILE_EDITOR_FIELDS,
  buildEditedProfile,
  profileInputValues,
} from './profile-editor.js';
import { listProfileSummaries, listShipmentSummaries, profiles, shipments } from './fixtures.js';

const VERDICT_CLASS = {
  KEEP: 'v-keep',
  QUARANTINE: 'v-quarantine',
  DISCARD: 'v-discard',
  'NEEDS REVIEW': 'v-review',
};

const demoSummaries = listShipmentSummaries();
const demoSummariesById = new Map(demoSummaries.map((item) => [item.id, item]));

const els = {
  grid: document.getElementById('shipment-grid'),
  runAll: document.getElementById('run-all'),
  results: document.getElementById('results'),
  batchSection: document.getElementById('batch-section'),
  batchSummary: document.getElementById('batch-summary'),
  batchRows: document.getElementById('batch-rows'),
  csvForm: document.getElementById('csv-form'),
  csvProfile: document.getElementById('csv-profile'),
  csvFile: document.getElementById('csv-file'),
  csvText: document.getElementById('csv-text'),
  csvSubmit: document.getElementById('csv-submit'),
  csvClear: document.getElementById('csv-clear'),
  csvStatus: document.getElementById('csv-status'),
  csvError: document.getElementById('csv-error'),
  profileForm: document.getElementById('profile-form'),
  profileTarget: document.getElementById('profile-target'),
  profileReset: document.getElementById('profile-reset'),
  profileStatus: document.getElementById('profile-status'),
  profileInputs: {
    allowedMinC: document.getElementById('profile-min'),
    allowedMaxC: document.getElementById('profile-max'),
    maxExcursionMinutes: document.getElementById('profile-excursion'),
    discardExcursionMinutes: document.getElementById('profile-discard-time'),
    discardPeakC: document.getElementById('profile-discard-peak'),
  },
};

const state = {
  reports: new Map(),
  activeId: null,
  uploadSequence: 0,
  busy: false,
  editedProfiles: new Map(),
  profileTimer: null,
};

const emptyStateMarkup = els.results.innerHTML;

function esc(value) {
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

function parseMs(iso) {
  const ms = Date.parse(String(iso ?? ''));
  return Number.isFinite(ms) ? ms : null;
}

function formatClock(iso) {
  const ms = parseMs(iso);
  return ms === null ? '—' : new Date(ms).toISOString().slice(11, 16);
}

function formatDateTime(iso) {
  const ms = parseMs(iso);
  return ms === null ? '—' : new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

function formatTemp(value) {
  return Number.isFinite(value) ? `${value}°C` : 'n/a';
}

function verdictClass(verdict) {
  return VERDICT_CLASS[verdict] ?? 'v-review';
}

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function scrollToResults() {
  const target = document.getElementById('results-section');
  if (!target) return;
  requestAnimationFrame(() => {
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    });
  });
}

function templateExplanation(report) {
  return {
    source: 'template',
    label: 'Deterministic template (static demo, no AI)',
    text: buildTemplateExplanation(report),
    model: null,
  };
}

function reportForDemo(id) {
  const shipment = shipments.find((item) => item.id === id);
  if (!shipment) return null;
  const profile =
    state.editedProfiles.get(id) ?? profiles[shipment.productProfileId];
  const report = evaluateShipment(shipment, profile);
  return { ...report, explanation: templateExplanation(report) };
}

function commitReport(report) {
  state.reports.set(report.shipment.id, report);
  state.activeId = report.shipment.id;
  updateCardStatus(report.shipment.id);
  renderResults();
  renderBatch();
}

function updateCardStatus(id) {
  const card = Array.from(els.grid.querySelectorAll('[data-card]')).find(
    (item) => item.dataset.card === id,
  );
  if (!card) return;
  const report = state.reports.get(id);
  const status = card.querySelector('[data-status]');
  if (!status || !report) return;
  status.innerHTML = `<button class="result-pill ${verdictClass(report.verdict)}" type="button" data-open="${esc(
    id,
  )}">${esc(report.verdict)} · view</button>`;
}

function renderShipmentCards() {
  els.grid.innerHTML = demoSummaries
    .map(
      (shipment, index) => `<article class="shipment-card" data-card="${esc(shipment.id)}">
        <div class="card-top">
          <span class="scenario-index">SCENARIO ${String(index + 1).padStart(2, '0')}</span>
          <span class="goal-chip">GOAL: ${esc(shipment.demoGoal)}</span>
        </div>
        <h3>${esc(shipment.label)}</h3>
        <p class="card-scenario">${esc(shipment.scenario)}</p>
        <dl class="card-meta">
          <div><dt>Product</dt><dd>${esc(shipment.productName)}</dd></div>
          <div><dt>Profile</dt><dd>${esc(shipment.profileName)} · ${esc(
            shipment.allowedMinC,
          )}–${esc(shipment.allowedMaxC)}°C</dd></div>
          <div><dt>Logger</dt><dd>${esc(shipment.loggerId)} · <span class="mock-inline">MOCK</span></dd></div>
        </dl>
        <div class="card-footer">
          <button class="btn btn-card" type="button" data-run="${esc(shipment.id)}">Evaluate shipment</button>
          <span class="card-status" data-status="${esc(shipment.id)}"></span>
        </div>
      </article>`,
    )
    .join('');
}

function runAllLabel(hasReports) {
  const count = demoSummaries.length;
  return hasReports
    ? `Run all ${count} demo shipments again`
    : `Evaluate all ${count} demo shipments`;
}

function runDemo(id) {
  const report = reportForDemo(id);
  if (!report) return;
  commitReport(report);
  scrollToResults();
}

function runAllDemos() {
  for (const shipment of shipments) {
    const report = reportForDemo(shipment.id);
    state.reports.set(shipment.id, report);
    state.activeId = shipment.id;
  }
  const first = shipments[0];
  if (first) state.activeId = first.id;
  demoSummaries.forEach((item) => updateCardStatus(item.id));
  renderResults();
  renderBatch();
  els.runAll.textContent = runAllLabel(true);
  scrollToResults();
}

function meterSvg(confidence) {
  const width = Math.max(0, Math.min(100, confidence));
  return `<svg class="confidence-meter" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="Confidence ${confidence} percent">
    <rect class="meter-track" x="0" y="0" width="100" height="10" rx="2"></rect>
    <rect class="meter-fill" x="0" y="0" width="${width}" height="10" rx="2"></rect>
  </svg>`;
}

function statHtml(value, label) {
  return `<div class="stat"><span class="stat-value">${esc(value)}</span><span class="stat-label">${esc(
    label,
  )}</span></div>`;
}

function summaryRows(rows) {
  return `<dl class="summary-list">${rows
    .map(
      ([term, description]) =>
        `<div class="summary-row"><dt>${esc(term)}</dt><dd>${esc(description)}</dd></div>`,
    )
    .join('')}</dl>`;
}

function evidenceTime(item) {
  if (!item.start) return 'No timestamp';
  const start = formatDateTime(item.start);
  if (!item.end || item.end === item.start) return `${start} UTC`;
  return `${start}–${formatClock(item.end)} UTC`;
}

function chartSvg(report) {
  const profile = report.profile ?? {};
  const readings = (Array.isArray(report.readings) ? report.readings : [])
    .filter((reading) => Number.isFinite(reading.tempC) && parseMs(reading.t) !== null)
    .map((reading) => ({ ...reading, ms: parseMs(reading.t) }))
    .sort((a, b) => a.ms - b.ms);

  const width = 760;
  const height = 280;
  const margin = { top: 20, right: 22, bottom: 34, left: 44 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  let startMs = parseMs(report.shipment?.expectedStart);
  let endMs = parseMs(report.shipment?.expectedEnd);
  if (startMs === null && readings.length > 0) startMs = readings[0].ms;
  if (endMs === null && readings.length > 0) endMs = readings[readings.length - 1].ms;
  if (startMs === null || endMs === null || endMs <= startMs || readings.length === 0) {
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="No usable temperature timeline">
      <text class="chart-empty" x="${width / 2}" y="${height / 2}" text-anchor="middle">No usable readings to plot</text>
    </svg>`;
  }

  const temps = readings.map((reading) => reading.tempC);
  const allowedMin = Number.isFinite(profile.allowedMinC) ? profile.allowedMinC : Math.min(...temps);
  const allowedMax = Number.isFinite(profile.allowedMaxC) ? profile.allowedMaxC : Math.max(...temps);
  const freezeThreshold = Number.isFinite(profile.freezeThresholdC) ? profile.freezeThresholdC : null;
  const maxGap = Number.isFinite(profile.maxGapMinutes) ? profile.maxGapMinutes : 60;

  const rawMin = Math.min(allowedMin, ...temps, ...(freezeThreshold === null ? [] : [freezeThreshold]));
  const rawMax = Math.max(allowedMax, ...temps);
  const pad = Math.max(1, (rawMax - rawMin) * 0.12);
  const yMin = Math.floor(rawMin - pad);
  let yMax = Math.ceil(rawMax + pad);
  if (yMax - yMin < 4) yMax = yMin + 4;

  const x = (ms) =>
    margin.left +
    Math.max(0, Math.min(1, (ms - startMs) / (endMs - startMs))) * innerWidth;
  const y = (temp) =>
    margin.top + Math.max(0, Math.min(1, (yMax - temp) / (yMax - yMin))) * innerHeight;
  const coord = (value) => Math.round(value * 10) / 10;

  const span = yMax - yMin;
  const tickStep = span <= 8 ? 2 : span <= 16 ? 5 : 10;
  const yTicks = [];
  for (let tick = Math.ceil(yMin / tickStep) * tickStep; tick <= yMax; tick += tickStep) {
    yTicks.push(tick);
  }
  if (yTicks.length === 0) yTicks.push(Math.round((yMin + yMax) / 2));

  const grid = yTicks
    .map((tick) => {
      const yPos = coord(y(tick));
      return `<line class="grid-line" x1="${margin.left}" y1="${yPos}" x2="${
        width - margin.right
      }" y2="${yPos}"></line>
      <text class="axis-text" x="${margin.left - 8}" y="${yPos}" text-anchor="end" dominant-baseline="middle">${tick}°</text>`;
    })
    .join('');

  const xAxis = [0, 0.25, 0.5, 0.75, 1]
    .map((fraction) => {
      const ms = startMs + fraction * (endMs - startMs);
      return `<text class="axis-text" x="${coord(x(ms))}" y="${height - 12}" text-anchor="middle">${formatClock(
        new Date(ms).toISOString(),
      )}</text>`;
    })
    .join('');

  const bandTop = coord(y(allowedMax));
  const bandBottom = coord(y(allowedMin));
  const bandHeight = Math.max(0, bandBottom - bandTop);
  const allowedBand = `<rect class="allowed-band" x="${margin.left}" y="${bandTop}" width="${innerWidth}" height="${bandHeight}" rx="2"></rect>
    <line class="allowed-edge" x1="${margin.left}" y1="${bandTop}" x2="${width - margin.right}" y2="${bandTop}"></line>
    <line class="allowed-edge" x1="${margin.left}" y1="${bandBottom}" x2="${width - margin.right}" y2="${bandBottom}"></line>
    <text class="band-label" x="${width - margin.right - 6}" y="${bandTop + 12}" text-anchor="end">${allowedMin}–${allowedMax}°C allowed</text>`;

  const freezeLine =
    freezeThreshold !== null && freezeThreshold >= yMin && freezeThreshold <= yMax
      ? `<line class="freeze-line" x1="${margin.left}" y1="${coord(y(freezeThreshold))}" x2="${
          width - margin.right
        }" y2="${coord(y(freezeThreshold))}"></line>
        <text class="freeze-label" x="${margin.left + 4}" y="${
          coord(y(freezeThreshold)) - 4
        }">${freezeThreshold}°C freeze</text>`
      : '';

  const gaps = Array.isArray(report.dataQuality?.gaps) ? report.dataQuality.gaps : [];
  const gapBands = gaps
    .map((gap) => {
      const x1 = coord(x(parseMs(gap.start)));
      const x2 = coord(x(parseMs(gap.end)));
      if (!(x2 > x1)) return '';
      const label =
        x2 - x1 > 64
          ? `<text class="gap-label" x="${coord((x1 + x2) / 2)}" y="${margin.top + 14}" text-anchor="middle">${durationText(
              gap.minutes,
            )} gap</text>`
          : '';
      return `<rect class="gap-band" x="${x1}" y="${margin.top}" width="${x2 - x1}" height="${innerHeight}"></rect>
        <line class="gap-edge" x1="${x1}" y1="${margin.top}" x2="${x1}" y2="${margin.top + innerHeight}"></line>
        <line class="gap-edge" x1="${x2}" y1="${margin.top}" x2="${x2}" y2="${margin.top + innerHeight}"></line>${label}`;
    })
    .join('');

  const excursionBands = [];
  for (const segment of report.excursion?.highSegments ?? []) {
    const x1 = coord(x(parseMs(segment.start)));
    const x2 = coord(x(parseMs(segment.end)));
    if (x2 > x1) {
      excursionBands.push(
        `<rect class="excursion-band-high" x="${x1}" y="${margin.top}" width="${x2 - x1}" height="${innerHeight}"></rect>`,
      );
    }
  }
  for (const segment of report.excursion?.lowSegments ?? []) {
    const x1 = coord(x(parseMs(segment.start)));
    const x2 = coord(x(parseMs(segment.end)));
    if (x2 > x1) {
      excursionBands.push(
        `<rect class="excursion-band-low" x="${x1}" y="${margin.top}" width="${x2 - x1}" height="${innerHeight}"></rect>`,
      );
    }
  }

  let path = '';
  let previousMs = null;
  for (const reading of readings) {
    const px = coord(x(reading.ms));
    const py = coord(y(reading.tempC));
    if (previousMs === null || reading.ms - previousMs > maxGap * 60000) {
      path += `M${px} ${py}`;
    } else {
      path += `L${px} ${py}`;
    }
    previousMs = reading.ms;
  }

  const dots = readings
    .map((reading) => {
      const outside =
        reading.tempC > allowedMax ||
        reading.tempC < allowedMin ||
        (freezeThreshold !== null && reading.tempC <= freezeThreshold);
      return `<circle class="${outside ? 'dot-out' : 'dot-in'}" cx="${coord(x(reading.ms))}" cy="${coord(
        y(reading.tempC),
      )}" r="2.2">
        <title>${esc(formatDateTime(reading.t))} UTC · ${esc(formatTemp(reading.tempC))}</title>
      </circle>`;
    })
    .join('');

  const ariaLabel = `Temperature timeline. Allowed ${allowedMin} to ${allowedMax} degrees Celsius. Highest ${Math.max(
    ...temps,
  )}, lowest ${Math.min(...temps)}.`;

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}">
    ${allowedBand}
    ${grid}
    ${gapBands}
    ${excursionBands.join('')}
    ${freezeLine}
    <path class="series-line" d="${path}"></path>
    ${dots}
    <line class="axis-line" x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${
      margin.top + innerHeight
    }"></line>
    <line class="axis-line" x1="${margin.left}" y1="${margin.top + innerHeight}" x2="${
      width - margin.right
    }" y2="${margin.top + innerHeight}"></line>
    ${xAxis}
  </svg>`;
}

function renderChartPanel(report) {
  const profile = report.profile ?? {};
  const allowedMin = Number.isFinite(profile.allowedMinC) ? profile.allowedMinC : '?';
  const allowedMax = Number.isFinite(profile.allowedMaxC) ? profile.allowedMaxC : '?';
  const freezeLegend = Number.isFinite(profile.freezeThresholdC)
    ? `<span class="legend-item"><span class="swatch swatch-freeze"></span>${esc(
        profile.freezeThresholdC,
      )}°C freeze threshold</span>`
    : '';
  return `<section class="panel">
    <div class="panel-head">
      <div>
        <h4>Temperature timeline</h4>
        <p class="panel-sub">Every usable reading, with the allowed range marked. Times UTC.</p>
      </div>
      <span class="range-chip">${esc(allowedMin)}–${esc(allowedMax)}°C</span>
    </div>
    <div class="chart-wrap">${chartSvg(report)}</div>
    <div class="legend" aria-label="Chart legend">
      <span class="legend-item"><span class="swatch swatch-range"></span>Allowed range</span>
      <span class="legend-item"><span class="swatch swatch-line"></span>Recorded reading</span>
      <span class="legend-item"><span class="swatch swatch-out"></span>Out of range</span>
      <span class="legend-item"><span class="swatch swatch-gap"></span>Logger gap</span>
      ${freezeLegend}
    </div>
    <p class="chart-note">Forward-hold method: each usable reading counts until the next usable reading. Intervals longer than ${esc(
      Number.isFinite(profile.maxGapMinutes) ? profile.maxGapMinutes : 60,
    )} min are excluded and shown as gaps.</p>
  </section>`;
}

function renderEvidence(report) {
  const evidence = Array.isArray(report.evidence) ? report.evidence : [];
  if (evidence.length === 0) {
    return '<p class="wellknown-idle">No evidence items recorded.</p>';
  }
  return `<ol class="evidence-list">${evidence
    .map((item) => {
      const severity = ['info', 'warning', 'critical'].includes(item.severity)
        ? item.severity
        : 'info';
      const minutes = Number.isFinite(item.minutes) ? ` · ${durationText(item.minutes)}` : '';
      return `<li class="evidence-item sev-${severity}">
        <span class="evidence-dot" aria-hidden="true"></span>
        <div>
          <div class="evidence-meta">
            <span class="evidence-type">${esc(item.title || item.type || 'Evidence')}</span>
            <span class="evidence-time">${esc(evidenceTime(item) + minutes)}</span>
          </div>
          <p>${esc(item.message ?? '')}</p>
        </div>
      </li>`;
    })
    .join('')}</ol>`;
}

function renderReport(report) {
  const shipment = report.shipment ?? {};
  const profile = report.profile ?? {};
  const excursion = report.excursion ?? {};
  const dataQuality = report.dataQuality ?? {};
  const summary = demoSummariesById.get(shipment.id);
  const scenarioIndex = demoSummaries.findIndex((item) => item.id === shipment.id);
  const isUpload = report.dataMode === 'upload';
  const gaps = Array.isArray(dataQuality.gaps) ? dataQuality.gaps : [];
  const allowedRange =
    Number.isFinite(profile.allowedMinC) && Number.isFinite(profile.allowedMaxC)
      ? `${profile.allowedMinC}–${profile.allowedMaxC}°C`
      : 'Not available';
  const windowLabel =
    shipment.expectedStart && shipment.expectedEnd
      ? `${formatDateTime(shipment.expectedStart)} → ${formatDateTime(shipment.expectedEnd)} UTC`
      : 'Not provided';
  const route =
    [shipment.origin, shipment.destination].filter(Boolean).join(' → ') || 'Not provided';

  const stats = [
    statHtml(durationText(excursion.totalMinutes), 'Out of range'),
    statHtml(formatTemp(excursion.peakC), `Peak · low ${formatTemp(excursion.minC)}`),
    statHtml(
      excursion.freezeMinutes > 0 ? durationText(excursion.freezeMinutes) : 'None',
      'Freeze exposure',
    ),
    statHtml(
      gaps.length > 0 ? durationText(dataQuality.gapMinutes) : 'None',
      gaps.length > 0 ? `${gaps.length} logger gap${gaps.length === 1 ? '' : 's'}` : 'Logger gaps',
    ),
    statHtml(String(dataQuality.readingCount ?? 0), 'Usable readings'),
    statHtml(`${report.confidence}%`, 'Confidence'),
  ].join('');

  const excursionSummary = summaryRows([
    ['Total out-of-range time', durationText(excursion.totalMinutes)],
    ['Above allowed maximum', durationText(excursion.highMinutes)],
    ['Below allowed minimum', durationText(excursion.lowMinutes)],
    [
      'Freeze exposure',
      excursion.freezeMinutes > 0
        ? `${durationText(excursion.freezeMinutes)} at or below ${formatTemp(profile.freezeThresholdC)}`
        : 'None',
    ],
    ['Peak / low reading', `${formatTemp(excursion.peakC)} / ${formatTemp(excursion.minC)}`],
    [
      'Product excursion limit',
      `${durationText(profile.maxExcursionMinutes)} out of range · ${durationText(
        profile.maxFreezeMinutes,
      )} freeze`,
    ],
    [
      'Discard threshold',
      `${durationText(profile.discardExcursionMinutes)} or peak above ${formatTemp(
        profile.discardPeakC,
      )}`,
    ],
    ['Method', 'Forward-held readings · UTC'],
  ]);

  const facts = `<table class="data-table"><tbody>
    <tr><th>Product</th><td><strong>${esc(shipment.productName ?? 'Unknown')}</strong></td></tr>
    <tr><th>Lot</th><td>${esc(shipment.lot ?? 'Not provided')}</td></tr>
    <tr><th>Product profile</th><td>${esc(profile.name ?? 'Unknown')} · ${esc(allowedRange)}</td></tr>
    <tr><th>Logger</th><td>${esc(shipment.loggerId ?? 'Unknown')}</td></tr>
    <tr><th>Route</th><td>${esc(route)}</td></tr>
    <tr><th>Shipment window</th><td>${esc(windowLabel)}</td></tr>
    <tr><th>Data mode</th><td>${
      isUpload
        ? '<strong>UPLOADED</strong> · evaluated locally as provided'
        : '<strong>MOCK</strong> · simulated demo data'
    }</td></tr>
    <tr><th>Engine</th><td>Deterministic v${esc(report.engine?.version ?? '1.0.0')} · UTC</td></tr>
  </tbody></table>`;

  const kicker = isUpload
    ? `UPLOADED · EVALUATED LOCALLY · ${esc(shipment.label)}`
    : `SCENARIO ${String(scenarioIndex + 1).padStart(2, '0')} · ${esc(
        summary?.demoGoal ?? report.verdict,
      )} GOAL · ${esc(shipment.label)}`;
  const dataBanner = isUpload
    ? '<p class="mock-banner upload-banner"><strong>UPLOADED LOGGER DATA</strong><span>Evaluated locally as provided. Not simulated demo data.</span></p>'
    : '<p class="mock-banner"><strong>SIMULATED DEMO DATA</strong><span>Not a real patient, product, or shipment.</span></p>';

  return `<article class="report-card ${verdictClass(report.verdict)}">
    <div class="report-hero">
      <div class="report-hero-main">
        <p class="report-kicker">${kicker}</p>
        <h3>${esc(report.verdict)}</h3>
        <p class="report-rationale">${esc(report.rationale)}</p>
        ${dataBanner}
        <div class="report-actions">
          <button class="btn btn-quiet" type="button" data-export="json" data-export-id="${esc(
            shipment.id,
          )}">Download evidence JSON</button>
          <button class="btn btn-quiet" type="button" data-export="html" data-export-id="${esc(
            shipment.id,
          )}">Download printable report</button>
        </div>
      </div>
      <aside class="verdict-panel">
        <span class="verdict-word">VERDICT LOCKED BY RULES</span>
        <span class="verdict-sub">${esc(report.confidence)}% confidence · 80% minimum for KEEP</span>
        ${meterSvg(report.confidence)}
        <span class="verdict-action-label">RECOMMENDED NEXT STEP</span>
        <p>${esc(report.recommendedNextStep)}</p>
      </aside>
    </div>

    <div class="stat-grid">${stats}</div>

    <div class="report-grid">
      ${renderChartPanel(report)}
      <section class="panel">
        <div class="panel-head">
          <div>
            <h4>Evidence timeline</h4>
            <p class="panel-sub">The exact recorded facts behind the verdict.</p>
          </div>
          <span class="count-chip">${report.evidence?.length ?? 0} items</span>
        </div>
        ${renderEvidence(report)}
      </section>
    </div>

    <div class="report-grid lower">
      <section class="panel">
        <div class="panel-head">
          <div>
            <h4>Excursion summary</h4>
            <p class="panel-sub">Measured against the supplied product profile.</p>
          </div>
          <span class="range-chip">${esc(allowedRange)}</span>
        </div>
        ${excursionSummary}
      </section>
      <section class="panel">
        <div class="panel-head">
          <div>
            <h4>Shipment record</h4>
            <p class="panel-sub">Inputs used by the deterministic engine.</p>
          </div>
        </div>
        ${facts}
      </section>
    </div>

    <section class="panel explanation-panel">
      <div class="panel-head">
        <div>
          <h4>Plain-language explanation</h4>
          <p class="panel-sub">Written from the finished rule result; no AI is used in this static demo.</p>
        </div>
        <span class="source-badge source-template">Deterministic template</span>
      </div>
      <p class="explanation-text">${esc(report.explanation?.text ?? report.rationale)}</p>
      <p class="ai-note">The verdict and evidence are unchanged by the explanation. A pharmacist or quality lead makes the final release decision.</p>
    </section>

    <details class="json-panel">
      <summary>Full report JSON (machine-readable)</summary>
      <pre>${esc(JSON.stringify(report, null, 2))}</pre>
    </details>
  </article>`;
}

function renderResults() {
  const reports = Array.from(state.reports.values());
  if (reports.length === 0) {
    els.results.innerHTML = emptyStateMarkup;
    return;
  }
  if (!state.activeId || !state.reports.has(state.activeId)) {
    state.activeId = reports[0].shipment.id;
  }

  const tabs = reports
    .map((report) => {
      const summary = demoSummariesById.get(report.shipment.id);
      const scenarioIndex = demoSummaries.findIndex((item) => item.id === report.shipment.id);
      const isUpload = report.dataMode === 'upload';
      const isActive = report.shipment.id === state.activeId;
      const kicker = isUpload
        ? 'UPLOADED · LOCAL EVALUATION'
        : `SCENARIO ${String(scenarioIndex + 1).padStart(2, '0')} · ${esc(
            summary?.demoGoal ?? 'REPORT',
          )} GOAL`;
      return `<button class="report-tab ${verdictClass(report.verdict)}${
        isActive ? ' is-active' : ''
      }" type="button" role="tab" aria-selected="${isActive}" data-report-tab="${esc(
        report.shipment.id,
      )}">
        <span class="tab-kicker">${kicker}</span>
        <span class="tab-label">${esc(report.shipment.label)}</span>
        <span class="tab-verdict">${esc(report.verdict)}</span>
      </button>`;
    })
    .join('');

  const active = state.reports.get(state.activeId);
  els.results.innerHTML = `<div class="batch-bar">
      <span><strong>${reports.length}</strong> report${
        reports.length === 1 ? '' : 's'
      } ready · static browser evaluation</span>
      <span class="mock-inline">SAME RULES MODULE</span>
    </div>
    <div class="report-tabs" role="tablist" aria-label="Evaluated shipments">${tabs}</div>
    <div id="active-report" role="tabpanel">${renderReport(active)}</div>`;
}

function renderBatch() {
  const reports = Array.from(state.reports.values());
  if (reports.length === 0) {
    els.batchSection.hidden = true;
    els.batchSummary.innerHTML = '';
    els.batchRows.innerHTML = '';
    return;
  }

  const summary = summarizeReports(reports);
  els.batchSummary.innerHTML = `<span class="batch-count"><strong>${
    summary.total
  }</strong>TOTAL EVALUATED</span>${summary.order
    .map(
      (verdict) =>
        `<span class="batch-count ${verdictClass(verdict)}"><strong>${
          summary.counts[verdict]
        }</strong>${esc(verdict)}</span>`,
    )
    .join('')}`;

  els.batchRows.innerHTML = sortReportsBySeverity(reports)
    .map((report) => {
      const demo = demoSummariesById.get(report.shipment.id);
      const dataLabel =
        report.dataMode === 'mock'
          ? 'Simulated demo'
          : report.dataMode === 'upload'
            ? 'Uploaded CSV'
            : report.dataMode ?? 'Unknown';
      return `<tr>
        <td><span class="batch-verdict ${verdictClass(report.verdict)}">${esc(report.verdict)}</span></td>
        <td>
          <span class="batch-label">${esc(report.shipment.label)}</span>
          <span class="batch-scenario">${esc(
            demo?.scenario ?? 'Uploaded logger data evaluated locally',
          )}</span>
        </td>
        <td class="batch-data">${esc(dataLabel)}</td>
        <td class="batch-conf">${esc(report.confidence)}%</td>
        <td class="batch-evidence">${esc(keyEvidenceText(report))}</td>
        <td><button class="batch-open" type="button" data-open="${esc(
          report.shipment.id,
        )}">View report</button></td>
      </tr>`;
    })
    .join('');
  els.batchSection.hidden = false;
}

function openReport(id) {
  if (!state.reports.has(id)) return;
  state.activeId = id;
  renderResults();
  scrollToResults();
}

function downloadBlob(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function exportReport(id, kind) {
  const report = state.reports.get(id);
  if (!report) return;
  if (kind === 'html') {
    downloadBlob(
      reportFilename(report, 'html'),
      buildPrintableReportHtml(report),
      'text/html;charset=utf-8',
    );
    return;
  }
  downloadBlob(
    reportFilename(report, 'json'),
    evidencePackJson(report),
    'application/json;charset=utf-8',
  );
}

function setCsvError(message) {
  els.csvError.textContent = message ?? '';
  els.csvError.hidden = !message;
}

function setCsvStatus(message) {
  els.csvStatus.textContent = message ?? '';
}

function setCsvBusy(busy) {
  state.busy = busy;
  els.csvSubmit.disabled = busy;
  els.csvSubmit.textContent = busy ? 'Evaluating…' : 'Evaluate CSV';
}

function baseProfileFor(shipment) {
  return shipment ? profiles[shipment.productProfileId] ?? null : null;
}

function selectedProfileShipment() {
  return demoSummaries.find((shipment) => shipment.id === els.profileTarget.value) ?? null;
}

function fillProfileInputs(profile) {
  const values = profileInputValues(profile);
  for (const field of PROFILE_EDITOR_FIELDS) {
    const input = els.profileInputs[field.key];
    if (input) input.value = values[field.key];
  }
}

function setProfileStatus(message) {
  els.profileStatus.textContent = message ?? '';
}

function syncProfileTarget() {
  const previous = els.profileTarget.value;
  els.profileTarget.innerHTML = demoSummaries
    .map(
      (shipment) =>
        `<option value="${esc(shipment.id)}">${esc(shipment.label)} · ${esc(
          baseProfileFor(shipment)?.name ?? shipment.profileName,
        )}</option>`,
    )
    .join('');
  const targetId = demoSummaries.some((shipment) => shipment.id === previous)
    ? previous
    : demoSummaries[0]?.id;
  if (targetId) els.profileTarget.value = targetId;
  const shipment = selectedProfileShipment();
  fillProfileInputs(
    shipment ? state.editedProfiles.get(shipment.id) ?? baseProfileFor(shipment) : null,
  );
}

function readProfileEditorValues() {
  const values = {};
  for (const field of PROFILE_EDITOR_FIELDS) {
    values[field.key] = els.profileInputs[field.key]?.value ?? '';
  }
  return values;
}

function applyProfileEdit() {
  const shipment = selectedProfileShipment();
  const base = baseProfileFor(shipment);
  if (!shipment || !base) return;
  const edited = buildEditedProfile(base, readProfileEditorValues());
  state.editedProfiles.set(shipment.id, edited);
  const report = reportForDemo(shipment.id);
  commitReport(report);
  const invalid = (report.dataQuality?.issues ?? []).some(
    (issue) => issue.code === 'invalid_profile',
  );
  setProfileStatus(
    invalid
      ? `Invalid profile values — fail-closed to ${report.verdict}. Fix the thresholds to recompute.`
      : `Live verdict: ${report.verdict} · ${report.confidence}% confidence (edited profile).`,
  );
}

function resetProfileEdit() {
  const shipment = selectedProfileShipment();
  const base = baseProfileFor(shipment);
  if (!shipment || !base) return;
  state.editedProfiles.delete(shipment.id);
  fillProfileInputs(base);
  if (state.reports.has(shipment.id)) {
    const report = reportForDemo(shipment.id);
    commitReport(report);
    setProfileStatus(`Default profile verdict: ${report.verdict}.`);
  } else {
    setProfileStatus('Default profile restored. Evaluate the shipment to see the verdict.');
  }
}

function loadProfiles() {
  const profileSummaries = listProfileSummaries();
  els.csvProfile.innerHTML = profileSummaries
    .map(
      (profile) =>
        `<option value="${esc(profile.id)}">${esc(profile.name)} · ${esc(
          profile.allowedMinC,
        )}–${esc(profile.allowedMaxC)}°C</option>`,
    )
    .join('');
  const preferred = profileSummaries.find((profile) => profile.id === 'vaccine-2-8');
  if (preferred) els.csvProfile.value = preferred.id;
  syncProfileTarget();
}

async function handleCsvFile() {
  const file = els.csvFile.files?.[0];
  if (!file) return;
  setCsvError('');
  try {
    const text = await file.text();
    if (text.length > 200000) {
      throw new Error('The selected CSV is too large. The limit is 200,000 characters.');
    }
    els.csvText.value = text;
    setCsvStatus(`${file.name} loaded (${text.length.toLocaleString()} characters).`);
  } catch (error) {
    setCsvStatus('');
    setCsvError(error instanceof Error ? error.message : 'Could not read the selected file.');
  }
}

function uploadShipment(readings, profile, sequence) {
  const first = readings[0];
  const last = readings[readings.length - 1];
  return {
    id: `upload-${sequence}`,
    label: `Uploaded ${profile.name} log`,
    scenario: 'User-supplied logger CSV evaluated with the selected product profile.',
    demoGoal: 'UPLOADED',
    productName: 'Uploaded logger data',
    lot: null,
    productProfileId: profile.id,
    loggerId: 'UPLOADED-CSV',
    carrier: null,
    origin: null,
    destination: null,
    expectedStart: first.t,
    expectedEnd: last.t,
    dataMode: 'upload',
    dataLabel: 'UPLOADED LOGGER DATA',
    readings,
  };
}

function submitCsv(event) {
  event.preventDefault();
  if (state.busy) return;
  setCsvError('');
  setCsvStatus('');

  const profileId = els.csvProfile.value;
  const profile = profiles[profileId];
  const csvText = els.csvText.value;
  if (!profile) {
    setCsvError('Choose a product profile before evaluating the CSV.');
    return;
  }
  if (!csvText.trim()) {
    setCsvError('Paste a CSV or choose a .csv file before evaluating.');
    return;
  }

  setCsvBusy(true);
  try {
    const parsed = parseReadingsCsv(csvText);
    state.uploadSequence += 1;
    const shipment = uploadShipment(parsed.readings, profile, state.uploadSequence);
    const report = evaluateShipment(shipment, profile);
    const withExplanation = { ...report, explanation: templateExplanation(report) };
    commitReport(withExplanation);
    setCsvStatus(
      `Evaluated ${report.dataQuality?.readingCount ?? 0} readings · verdict ${report.verdict}.`,
    );
    scrollToResults();
  } catch (error) {
    setCsvError(error instanceof Error ? error.message : 'Could not evaluate the CSV.');
  } finally {
    setCsvBusy(false);
  }
}

function clearCsv() {
  els.csvText.value = '';
  els.csvFile.value = '';
  setCsvError('');
  setCsvStatus('');
}

els.grid.addEventListener('click', (event) => {
  const runButton = event.target.closest('[data-run]');
  if (runButton) {
    runDemo(runButton.dataset.run);
    return;
  }
  const openButton = event.target.closest('[data-open]');
  if (openButton) openReport(openButton.dataset.open);
});

els.runAll.addEventListener('click', runAllDemos);

els.results.addEventListener('click', (event) => {
  const exportButton = event.target.closest('[data-export]');
  if (exportButton) {
    exportReport(exportButton.dataset.exportId, exportButton.dataset.export);
    return;
  }
  const tab = event.target.closest('[data-report-tab]');
  if (!tab) return;
  state.activeId = tab.dataset.reportTab;
  renderResults();
});

els.batchSection.addEventListener('click', (event) => {
  const button = event.target.closest('[data-open]');
  if (button) openReport(button.dataset.open);
});

els.csvForm.addEventListener('submit', submitCsv);
els.csvFile.addEventListener('change', handleCsvFile);
els.csvClear.addEventListener('click', clearCsv);

els.profileTarget.addEventListener('change', () => {
  const shipment = selectedProfileShipment();
  if (!shipment) return;
  fillProfileInputs(
    state.editedProfiles.get(shipment.id) ?? baseProfileFor(shipment),
  );
  const report = state.reports.get(shipment.id);
  setProfileStatus(
    report
      ? `Showing the ${state.editedProfiles.has(shipment.id) ? 'edited' : 'default'} profile. Last verdict: ${report.verdict}.`
      : 'Edit a value to recompute the verdict live.',
  );
});

els.profileForm.addEventListener('input', (event) => {
  if (!event.target.matches('input[type="number"]')) return;
  clearTimeout(state.profileTimer);
  state.profileTimer = setTimeout(applyProfileEdit, 300);
});

els.profileReset.addEventListener('click', resetProfileEdit);

renderShipmentCards();
loadProfiles();
els.runAll.textContent = runAllLabel(false);
