import { keyEvidenceText, sortReportsBySeverity, summarizeReports } from './batch.js';
import {
  buildPrintableReportHtml,
  evidencePackJson,
  reportFilename,
} from './report.js';
import {
  PROFILE_EDITOR_FIELDS,
  buildEditedProfile,
  profileInputValues,
} from './profile-editor.js';

const VERDICT_CLASS = {
    KEEP: 'v-keep',
    QUARANTINE: 'v-quarantine',
    DISCARD: 'v-discard',
    'NEEDS REVIEW': 'v-review',
  };

  const els = {
    grid: document.getElementById('shipment-grid'),
    runAll: document.getElementById('run-all'),
    results: document.getElementById('results'),
    wellknownButton: document.getElementById('wellknown-button'),
    wellknownResults: document.getElementById('wellknown-results'),
    csvForm: document.getElementById('csv-form'),
    csvProfile: document.getElementById('csv-profile'),
    csvFile: document.getElementById('csv-file'),
    csvText: document.getElementById('csv-text'),
    csvSubmit: document.getElementById('csv-submit'),
    csvClear: document.getElementById('csv-clear'),
    csvStatus: document.getElementById('csv-status'),
    csvError: document.getElementById('csv-error'),
    batchSection: document.getElementById('batch-section'),
    batchSummary: document.getElementById('batch-summary'),
    batchRows: document.getElementById('batch-rows'),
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
    shipments: [],
    uploads: new Map(),
    reports: new Map(),
    profiles: new Map(),
    editedProfiles: new Map(),
    activeId: null,
    running: new Set(),
    batchRunning: false,
    csvBusy: false,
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

  function safeUrl(raw) {
    try {
      const url = new URL(String(raw), window.location.origin);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
    } catch {
      return null;
    }
    return null;
  }

  function durationText(minutes) {
    if (!Number.isFinite(minutes)) return 'n/a';
    const rounded = Math.max(0, Math.round(minutes));
    if (rounded < 60) return `${rounded} min`;
    const hours = Math.floor(rounded / 60);
    const mins = rounded % 60;
    return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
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

  function findCard(id) {
    return (
      Array.from(els.grid.querySelectorAll('[data-card]')).find(
        (card) => card.dataset.card === id,
      ) ?? null
    );
  }

  function summaryFor(id) {
    return (
      state.shipments.find((shipment) => shipment.id === id) ??
      state.uploads.get(id) ??
      null
    );
  }

  function orderedReports() {
    return Array.from(state.reports.values());
  }

  function resultPillHtml(id) {
    const report = state.reports.get(id);
    if (!report) return '';
    const summary = summaryFor(id);
    return `<button class="result-pill ${verdictClass(report.verdict)}" type="button" data-open="${esc(
      id,
    )}" aria-label="Open ${esc(report.verdict)} report for ${esc(summary?.label ?? id)}">${esc(
      report.verdict,
    )} · view</button>`;
  }

  function renderShipmentCards() {
    els.grid.innerHTML = state.shipments
      .map((shipment, index) => {
        const range =
          Number.isFinite(shipment.allowedMinC) && Number.isFinite(shipment.allowedMaxC)
            ? `${shipment.allowedMinC}–${shipment.allowedMaxC}°C`
            : 'See profile';
        return `<article class="shipment-card" data-card="${esc(shipment.id)}">
          <div class="card-top">
            <span class="scenario-index">SCENARIO ${String(index + 1).padStart(2, '0')}</span>
            <span class="goal-chip">GOAL: ${esc(shipment.demoGoal)}</span>
          </div>
          <h3>${esc(shipment.label)}</h3>
          <p class="card-scenario">${esc(shipment.scenario)}</p>
          <dl class="card-meta">
            <div><dt>Product</dt><dd>${esc(shipment.productName)}</dd></div>
            <div><dt>Profile</dt><dd>${esc(shipment.profileName)} · ${esc(range)}</dd></div>
            <div><dt>Logger</dt><dd>${esc(shipment.loggerId)} · <span class="mock-inline">MOCK</span></dd></div>
          </dl>
          <div class="card-footer">
            <button class="btn btn-card" type="button" data-run="${esc(shipment.id)}">Evaluate shipment</button>
            <span class="card-status" data-status="${esc(shipment.id)}">${resultPillHtml(shipment.id)}</span>
          </div>
        </article>`;
      })
      .join('');
  }

  function updateCardResult(id) {
    const card = findCard(id);
    if (!card) return;
    const status = card.querySelector('[data-status]');
    if (status) status.innerHTML = resultPillHtml(id);
    const button = card.querySelector('[data-run]');
    if (button && !state.batchRunning) {
      button.textContent = state.reports.has(id) ? 'Run again' : 'Evaluate shipment';
    }
  }

  function showCardError(card, error) {
    const existing = card.querySelector('.card-error');
    if (existing) existing.remove();
    const message = document.createElement('p');
    message.className = 'card-error';
    message.setAttribute('role', 'alert');
    message.textContent = `Could not evaluate this shipment: ${
      error instanceof Error ? error.message : 'unknown error'
    }`;
    card.appendChild(message);
  }

  async function parseJsonResponse(response) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  async function runShipment(id, options = {}) {
    if (!id || state.running.has(id)) return null;
    const card = findCard(id);
    if (!card) return null;
    const button = card.querySelector('[data-run]');
    const existingError = card.querySelector('.card-error');
    if (existingError) existingError.remove();
    const profile = options.profile ?? state.editedProfiles.get(id);

    state.running.add(id);
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = 'Evaluating…';
    }

    try {
      const requestBody = { shipmentId: id };
      if (profile) requestBody.profile = profile;
      if (options.explanationMode) requestBody.explanationMode = options.explanationMode;
      const response = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(requestBody),
      });
      const data = await parseJsonResponse(response);
      if (!response.ok) {
        throw new Error(data?.error?.message || `Request failed (HTTP ${response.status}).`);
      }
      if (!data || !data.verdict || !data.explanation || !data.shipment) {
        throw new Error('The server returned an incomplete report.');
      }

      state.reports.set(id, data);
      state.activeId = id;
      updateCardResult(id);
      renderResults();
      renderBatch();
      return data;
    } catch (error) {
      showCardError(card, error);
      return null;
    } finally {
      state.running.delete(id);
      if (button) {
        button.removeAttribute('aria-busy');
        button.disabled = state.batchRunning;
        button.textContent = state.reports.has(id) ? 'Run again' : 'Evaluate shipment';
      }
    }
  }

  function runAllLabel(hasFailures) {
    const count = state.shipments.length;
    return hasFailures
      ? `Retry all ${count} shipments`
      : `Evaluate all ${count} shipments`;
  }

  async function runAllShipments() {
    if (state.batchRunning || state.shipments.length === 0) return;
    state.batchRunning = true;
    els.runAll.disabled = true;
    const cardButtons = Array.from(els.grid.querySelectorAll('[data-run]'));
    cardButtons.forEach((button) => {
      button.disabled = true;
    });

    let failures = 0;
    try {
      for (let index = 0; index < state.shipments.length; index += 1) {
        els.runAll.textContent = `Evaluating ${index + 1} of ${state.shipments.length}…`;
        const report = await runShipment(state.shipments[index].id);
        if (!report) failures += 1;
      }

      const reports = orderedReports();
      if (reports.length > 0) state.activeId = reports[0].shipment.id;
      renderResults();
      renderBatch();
      if (reports.length > 0) scrollToResults();
    } finally {
      state.batchRunning = false;
      els.runAll.disabled = false;
      els.runAll.textContent = runAllLabel(failures > 0);
      cardButtons.forEach((button) => {
        button.disabled = false;
        button.textContent = state.reports.has(button.dataset.run)
          ? 'Run again'
          : 'Evaluate shipment';
      });
    }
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

  function renderResults() {
    const reports = orderedReports();
    if (reports.length === 0) {
      els.results.innerHTML = emptyStateMarkup;
      return;
    }

    if (!state.activeId || !state.reports.has(state.activeId)) {
      state.activeId = reports[0].shipment.id;
    }

    const tabs = reports
      .map((report) => {
        const summary = summaryFor(report.shipment.id);
        const scenarioIndex = state.shipments.findIndex(
          (shipment) => shipment.id === report.shipment.id,
        );
        const isActive = report.shipment.id === state.activeId;
        const kicker =
          summary?.kind === 'upload'
            ? 'UPLOADED · EVALUATED DATA'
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
    const engineVersion = active.engine?.version ?? '1.0.0';

    els.results.innerHTML = `<div class="batch-bar">
        <span><strong>${reports.length}</strong> report${
          reports.length === 1 ? '' : 's'
        } ready · built-ins are simulated demo data; uploads are evaluated as provided</span>
        <span class="mock-inline">DETERMINISTIC ENGINE v${esc(engineVersion)}</span>
      </div>
      <div class="report-tabs" role="tablist" aria-label="Evaluated shipments">${tabs}</div>
      <div id="active-report" role="tabpanel">${renderReport(active)}</div>`;
  }

  function uploadSummaryFromReport(report) {
    const shipment = report.shipment ?? {};
    const profile = report.profile ?? {};
    return {
      id: shipment.id,
      label: shipment.label ?? 'Uploaded logger log',
      scenario: 'Uploaded logger data evaluated with the selected product profile.',
      demoGoal: 'UPLOADED',
      productName: shipment.productName ?? 'Uploaded logger data',
      lot: null,
      productProfileId: profile.id ?? null,
      profileName: profile.name ?? 'Unknown profile',
      allowedMinC: profile.allowedMinC,
      allowedMaxC: profile.allowedMaxC,
      maxExcursionMinutes: profile.maxExcursionMinutes,
      maxGapMinutes: profile.maxGapMinutes,
      loggerId: shipment.loggerId ?? 'UPLOADED-CSV',
      origin: null,
      destination: null,
      expectedStart: shipment.expectedStart,
      expectedEnd: shipment.expectedEnd,
      dataMode: 'upload',
      dataLabel: 'UPLOADED LOGGER DATA',
      kind: 'upload',
    };
  }

  function renderBatch() {
    const reports = orderedReports();
    if (reports.length === 0) {
      els.batchSection.hidden = true;
      els.batchSummary.innerHTML = '';
      els.batchRows.innerHTML = '';
      return;
    }

    const summary = summarizeReports(reports);
    const chips = summary.order
      .map(
        (verdict) =>
          `<span class="batch-count ${verdictClass(verdict)}"><strong>${
            summary.counts[verdict]
          }</strong>${esc(verdict)}</span>`,
      )
      .join('');
    els.batchSummary.innerHTML = `<span class="batch-count"><strong>${summary.total}</strong>TOTAL EVALUATED</span>${chips}`;

    els.batchRows.innerHTML = sortReportsBySeverity(reports)
      .map((report) => {
        const item = summaryFor(report.shipment.id);
        const dataLabel =
          report.dataMode === 'mock'
            ? 'Simulated demo'
            : report.dataMode === 'upload'
              ? 'Uploaded CSV'
              : report.dataMode ?? 'Unknown';
        const scenario =
          item?.kind === 'upload'
            ? 'Uploaded logger data'
            : item?.scenario ?? 'Built-in demo shipment';
        return `<tr>
          <td><span class="batch-verdict ${verdictClass(report.verdict)}">${esc(
            report.verdict,
          )}</span></td>
          <td>
            <span class="batch-label">${esc(item?.label ?? report.shipment.label)}</span>
            <span class="batch-scenario">${esc(scenario)}</span>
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
    const sameDay =
      typeof item.start === 'string' &&
      typeof item.end === 'string' &&
      item.start.slice(0, 10) === item.end.slice(0, 10);
    const end = sameDay ? formatClock(item.end) : formatDateTime(item.end);
    return `${start}–${end} UTC`;
  }

  function chartSvg(report) {
    const profile = report.profile ?? {};
    const allReadings = Array.isArray(report.readings) ? report.readings : [];
    const readings = allReadings
      .filter((reading) => Number.isFinite(reading.tempC) && parseMs(reading.t) !== null)
      .map((reading) => ({ ...reading, ms: parseMs(reading.t) }))
      .sort((a, b) => a.ms - b.ms);

    const width = 760;
    const height = 300;
    const margin = { top: 20, right: 22, bottom: 34, left: 44 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    let startMs = parseMs(report.shipment?.expectedStart);
    let endMs = parseMs(report.shipment?.expectedEnd);
    if (startMs === null && readings.length > 0) startMs = readings[0].ms;
    if (endMs === null && readings.length > 0) endMs = readings[readings.length - 1].ms;
    if (startMs === null || endMs === null || endMs <= startMs) {
      return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="No temperature timeline available">
        <text class="chart-empty" x="${width / 2}" y="${height / 2}" text-anchor="middle">No usable readings to plot</text>
      </svg>`;
    }

    if (readings.length === 0) {
      return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="No usable temperature readings">
        <text class="chart-empty" x="${width / 2}" y="${height / 2}" text-anchor="middle">No usable readings to plot</text>
      </svg>`;
    }

    const temps = readings.map((reading) => reading.tempC);
    const allowedMin = Number.isFinite(profile.allowedMinC)
      ? profile.allowedMinC
      : Math.min(...temps);
    const allowedMax = Number.isFinite(profile.allowedMaxC)
      ? profile.allowedMaxC
      : Math.max(...temps);
    const freezeThreshold = Number.isFinite(profile.freezeThresholdC)
      ? profile.freezeThresholdC
      : null;
    const maxGap = Number.isFinite(profile.maxGapMinutes) ? profile.maxGapMinutes : 60;

    const rawMin = Math.min(
      allowedMin,
      ...temps,
      ...(freezeThreshold === null ? [] : [freezeThreshold]),
    );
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
    let yTicks = [];
    for (let tick = Math.ceil(yMin / tickStep) * tickStep; tick <= yMax; tick += tickStep) {
      yTicks.push(tick);
    }
    if (yTicks.length === 0) yTicks = [Math.round((yMin + yMax) / 2)];

    const xTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
      fraction,
      ms: startMs + fraction * (endMs - startMs),
    }));

    const grid = yTicks
      .map((tick) => {
        const yPos = coord(y(tick));
        return `<line class="grid-line" x1="${margin.left}" y1="${yPos}" x2="${
          width - margin.right
        }" y2="${yPos}"></line>
        <text class="axis-text" x="${margin.left - 8}" y="${yPos}" text-anchor="end" dominant-baseline="middle">${tick}°</text>`;
      })
      .join('');

    const xAxis = xTicks
      .map(
        (tick) =>
          `<text class="axis-text" x="${coord(x(tick.ms))}" y="${
            height - 12
          }" text-anchor="middle">${formatClock(new Date(tick.ms).toISOString())}</text>`,
      )
      .join('');

    const bandTop = coord(y(allowedMax));
    const bandBottom = coord(y(allowedMin));
    const bandHeight = Math.max(0, bandBottom - bandTop);
    const allowedBand = `<rect class="allowed-band" x="${margin.left}" y="${bandTop}" width="${innerWidth}" height="${bandHeight}" rx="2"></rect>
      <line class="allowed-edge" x1="${margin.left}" y1="${bandTop}" x2="${
      width - margin.right
    }" y2="${bandTop}"></line>
      <line class="allowed-edge" x1="${margin.left}" y1="${bandBottom}" x2="${
      width - margin.right
    }" y2="${bandBottom}"></line>
      <text class="band-label" x="${width - margin.right - 6}" y="${bandTop + 12}" text-anchor="end">${allowedMin}–${allowedMax}°C allowed</text>`;

    const freezeLine =
      freezeThreshold !== null && freezeThreshold >= yMin && freezeThreshold <= yMax
        ? `<line class="freeze-line" x1="${margin.left}" y1="${coord(
            y(freezeThreshold),
          )}" x2="${width - margin.right}" y2="${coord(y(freezeThreshold))}"></line>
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
            ? `<text class="gap-label" x="${coord((x1 + x2) / 2)}" y="${
                margin.top + 14
              }" text-anchor="middle">${durationText(gap.minutes)} gap</text>`
            : '';
        return `<rect class="gap-band" x="${x1}" y="${margin.top}" width="${
          x2 - x1
        }" height="${innerHeight}"></rect>
          <line class="gap-edge" x1="${x1}" y1="${margin.top}" x2="${x1}" y2="${
          margin.top + innerHeight
        }"></line>
          <line class="gap-edge" x1="${x2}" y1="${margin.top}" x2="${x2}" y2="${
          margin.top + innerHeight
        }"></line>${label}`;
      })
      .join('');

    const excursionBands = [];
    for (const segment of report.excursion?.highSegments ?? []) {
      const x1 = coord(x(parseMs(segment.start)));
      const x2 = coord(x(parseMs(segment.end)));
      if (x2 > x1) {
        excursionBands.push(
          `<rect class="excursion-band-high" x="${x1}" y="${margin.top}" width="${
            x2 - x1
          }" height="${innerHeight}"></rect>`,
        );
      }
    }
    for (const segment of report.excursion?.lowSegments ?? []) {
      const x1 = coord(x(parseMs(segment.start)));
      const x2 = coord(x(parseMs(segment.end)));
      if (x2 > x1) {
        excursionBands.push(
          `<rect class="excursion-band-low" x="${x1}" y="${margin.top}" width="${
            x2 - x1
          }" height="${innerHeight}"></rect>`,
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
        return `<circle class="${outside ? 'dot-out' : 'dot-in'}" cx="${coord(
          x(reading.ms),
        )}" cy="${coord(y(reading.tempC))}" r="2.2">
          <title>${esc(formatDateTime(reading.t))} UTC · ${esc(formatTemp(reading.tempC))}</title>
        </circle>`;
      })
      .join('');

    const highest = Math.max(...temps);
    const lowest = Math.min(...temps);
    const ariaLabel = `Temperature timeline from ${formatDateTime(
      new Date(startMs).toISOString(),
    )} to ${formatDateTime(new Date(endMs).toISOString())} UTC. Allowed ${allowedMin} to ${allowedMax} degrees Celsius. Highest ${highest}, lowest ${lowest}.`;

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
      <line class="axis-line" x1="${margin.left}" y1="${
      margin.top + innerHeight
    }" x2="${width - margin.right}" y2="${margin.top + innerHeight}"></line>
      ${xAxis}
    </svg>`;
  }

  function renderChartPanel(report) {
    const profile = report.profile ?? {};
    const allowedMin = Number.isFinite(profile.allowedMinC) ? profile.allowedMinC : '?';
    const allowedMax = Number.isFinite(profile.allowedMaxC) ? profile.allowedMaxC : '?';
    const maxGap = Number.isFinite(profile.maxGapMinutes) ? profile.maxGapMinutes : 60;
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
        maxGap,
      )} min are excluded and shown as gaps.</p>
    </section>`;
  }

  function renderEvidence(report) {
    const evidence = Array.isArray(report.evidence) ? report.evidence : [];
    if (evidence.length === 0) {
      return `<p class="wellknown-idle">No evidence items recorded.</p>`;
    }
    return `<ol class="evidence-list">${evidence
      .map((item) => {
        const severity = ['info', 'warning', 'critical'].includes(item.severity)
          ? item.severity
          : 'info';
        const minutes = Number.isFinite(item.minutes)
          ? ` · ${durationText(item.minutes)}`
          : '';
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

  function renderExplanation(report) {
    const explanation = report.explanation ?? {};
    const isGemini = explanation.source === 'gemini';
    const badgeClass = isGemini ? 'source-gemini' : 'source-template';
    const badgeLabel = isGemini ? 'Gemini explanation' : 'Template fallback';
    const reason =
      !isGemini && explanation.reason
        ? `<p class="fallback-note">Gemini was not used: ${esc(
            explanation.reason,
          )}. The deterministic verdict and evidence are unchanged.</p>`
        : '';
    const note = isGemini
      ? `Generated from the locked rule report${
          explanation.model ? ` with ${esc(explanation.model)}` : ''
        }. The explanation cannot change the verdict, scores, or evidence.`
      : 'A clearly labelled template is used when no Gemini key is configured or Gemini is unavailable. The verdict does not depend on the AI layer.';
    return `<section class="panel explanation-panel">
      <div class="panel-head">
        <div>
          <h4>Plain-language explanation</h4>
          <p class="panel-sub">Written from the finished rule result, not used to compute it.</p>
        </div>
        <span class="source-badge ${badgeClass}">${badgeLabel}</span>
      </div>
      <p class="explanation-text">${esc(explanation.text ?? report.rationale ?? '')}</p>
      ${reason}
      <p class="ai-note">${note} A pharmacist or quality lead makes the final release decision.</p>
    </section>`;
  }

  function renderReport(report) {
    const shipment = report.shipment ?? {};
    const profile = report.profile ?? {};
    const excursion = report.excursion ?? {};
    const dataQuality = report.dataQuality ?? {};
    const verdictColor = verdictClass(report.verdict);
    const summary = summaryFor(shipment.id);
    const isUpload = report.dataMode === 'upload';
    const scenarioIndex = state.shipments.findIndex((item) => item.id === shipment.id);
    const gaps = Array.isArray(dataQuality.gaps) ? dataQuality.gaps : [];
    const allowedRange =
      Number.isFinite(profile.allowedMinC) && Number.isFinite(profile.allowedMaxC)
        ? `${profile.allowedMinC}–${profile.allowedMaxC}°C`
        : 'Not available';
    const windowLabel =
      shipment.expectedStart && shipment.expectedEnd
        ? `${formatDateTime(shipment.expectedStart)} → ${formatDateTime(
            shipment.expectedEnd,
          )} UTC`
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
        gaps.length > 0
          ? `${gaps.length} logger gap${gaps.length === 1 ? '' : 's'}`
          : 'Logger gaps',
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
          ? `${durationText(excursion.freezeMinutes)} at or below ${formatTemp(
              profile.freezeThresholdC,
            )}`
          : 'None',
      ],
      ['Peak / low reading', `${formatTemp(excursion.peakC)} / ${formatTemp(excursion.minC)}`],
      [
        'Product excursion limit',
        `${durationText(profile.maxExcursionMinutes)} out of range${
          Number.isFinite(profile.maxFreezeMinutes)
            ? ` · ${durationText(profile.maxFreezeMinutes)} freeze`
            : ''
        }`,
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
          ? '<strong>UPLOADED</strong> · evaluated as provided'
          : '<strong>MOCK</strong> · simulated demo data'
      }</td></tr>
      <tr><th>Engine</th><td>Deterministic v${esc(report.engine?.version ?? '1.0.0')} · UTC</td></tr>
    </tbody></table>`;

    const kicker = isUpload
      ? `UPLOADED · EVALUATED DATA · ${esc(shipment.label)}`
      : `SCENARIO ${String(scenarioIndex + 1).padStart(2, '0')} · ${esc(
          summary?.demoGoal ?? report.verdict,
        )} GOAL · ${esc(shipment.label)} · lot ${esc(shipment.lot)}`;
    const dataBanner = isUpload
      ? `<p class="mock-banner upload-banner"><strong>UPLOADED LOGGER DATA</strong><span>Evaluated as provided; verify the source file. Not simulated demo data.</span></p>`
      : `<p class="mock-banner"><strong>SIMULATED DEMO DATA</strong><span>Not a real patient, product, or shipment.</span></p>`;

    return `<article class="report-card ${verdictColor}">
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

      ${renderExplanation(report)}

      <details class="json-panel">
        <summary>Full report JSON (machine-readable)</summary>
        <pre>${esc(JSON.stringify(report, null, 2))}</pre>
      </details>
    </article>`;
  }

  function focusReportTab(id) {
    const tab = Array.from(els.results.querySelectorAll('[data-report-tab]')).find(
      (button) => button.dataset.reportTab === id,
    );
    if (tab) tab.focus();
  }

  function renderWellknown(data) {
    if (!data || data.ok !== true) {
      const docs = safeUrl(data?.docs) ?? 'https://wellknown.network/docs/api';
      return `<p class="wellknown-error">Wellknown discovery is unavailable right now. The core ColdChain Guardian demo is unaffected. <a href="${esc(
        docs,
      )}" target="_blank" rel="noreferrer">Read the API docs</a>.</p>`;
    }

    const results = Array.isArray(data.results) ? data.results : [];
    const source = `<p class="wellknown-source">Read-only live response from ${esc(
      data.source ?? 'wellknown.network',
    )} for “${esc(data.query ?? '')}” · ${results.length}${
      results.length === 1 ? ' record' : ' records'
    }. Discovery only; it never affects a verdict.</p>`;

    if (results.length === 0) {
      return `${source}<p class="wellknown-idle">No matching MCP records were returned. This optional path is not needed for the demo.</p>`;
    }

    const items = results
      .map((item) => {
        const endpoint = safeUrl(item.primaryEndpointUrl);
        const record = safeUrl(item.recordUrl);
        const protocols = (Array.isArray(item.protocols) ? item.protocols : [])
          .map((protocol) =>
            typeof protocol === 'string'
              ? protocol
              : typeof protocol?.name === 'string'
                ? protocol.name
                : '',
          )
          .filter(Boolean);
        const observed = parseMs(item.lastObservedOkAt);
        return `<li class="wellknown-item">
          <div class="wk-head">
            <strong>${esc(item.name ?? 'Unnamed record')}</strong>
            <span class="wk-status">${esc(item.status ?? 'unknown')}</span>
          </div>
          <p>${esc(item.summary || 'No summary provided.')}</p>
          <span class="wk-meta">
            ${item.kind ? `<span>${esc(item.kind)}</span>` : ''}
            ${protocols.length ? `<span>${esc(protocols.join(' · '))}</span>` : ''}
            ${endpoint ? `<a href="${esc(endpoint)}" target="_blank" rel="noreferrer">endpoint</a>` : ''}
            ${record ? `<a href="${esc(record)}" target="_blank" rel="noreferrer">record</a>` : ''}
            ${item.claimVerified ? '<span class="wk-verified">claim verified</span>' : ''}
            ${observed !== null ? `<span>observed ${esc(formatDateTime(item.lastObservedOkAt))} UTC</span>` : ''}
          </span>
        </li>`;
      })
      .join('');

    return `${source}<ul class="wellknown-list">${items}</ul>`;
  }

  async function loadWellknown() {
    els.wellknownButton.disabled = true;
    els.wellknownButton.textContent = 'Searching…';
    els.wellknownResults.innerHTML =
      '<p class="wellknown-idle">Contacting wellknown.network…</p>';
    try {
      const response = await fetch('/api/wellknown/related', {
        headers: { accept: 'application/json' },
      });
      const data = await parseJsonResponse(response);
      if (!response.ok) {
        throw new Error(data?.error?.message || `HTTP ${response.status}`);
      }
      els.wellknownResults.innerHTML = renderWellknown(data);
    } catch {
      els.wellknownResults.innerHTML = renderWellknown({
        ok: false,
        docs: 'https://wellknown.network/docs/api',
      });
    } finally {
      els.wellknownButton.disabled = false;
      els.wellknownButton.textContent = 'Refresh Wellknown';
    }
  }

  function setCsvError(message) {
    els.csvError.textContent = message ?? '';
    els.csvError.hidden = !message;
  }

  function setCsvStatus(message) {
    els.csvStatus.textContent = message ?? '';
  }

  function setCsvBusy(busy) {
    state.csvBusy = busy;
    els.csvSubmit.disabled = busy;
    els.csvSubmit.textContent = busy ? 'Evaluating…' : 'Evaluate CSV';
    els.csvSubmit.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function baseProfileFor(shipment) {
    return state.profiles.get(shipment?.productProfileId) ?? null;
  }

  function selectedProfileShipment() {
    return state.shipments.find((shipment) => shipment.id === els.profileTarget.value) ?? null;
  }

  function fillProfileInputs(profile) {
    const values = profileInputValues(profile);
    for (const field of PROFILE_EDITOR_FIELDS) {
      const input = els.profileInputs[field.key];
      if (input) input.value = values[field.key];
    }
  }

  function syncProfileTarget() {
    if (!els.profileTarget || state.shipments.length === 0 || state.profiles.size === 0) return;
    const previous = els.profileTarget.value;
    els.profileTarget.innerHTML = state.shipments
      .map((shipment) => {
        const profile = baseProfileFor(shipment);
        return `<option value="${esc(shipment.id)}">${esc(shipment.label)} · ${esc(
          profile?.name ?? shipment.profileName ?? 'Profile',
        )}</option>`;
      })
      .join('');
    const targetId = state.shipments.some((shipment) => shipment.id === previous)
      ? previous
      : state.shipments[0].id;
    els.profileTarget.value = targetId;
    const shipment = selectedProfileShipment();
    const profile = shipment
      ? (state.editedProfiles.get(shipment.id) ?? baseProfileFor(shipment))
      : null;
    fillProfileInputs(profile);
  }

  function setProfileStatus(message) {
    els.profileStatus.textContent = message ?? '';
  }

  function readProfileEditorValues() {
    const values = {};
    for (const field of PROFILE_EDITOR_FIELDS) {
      values[field.key] = els.profileInputs[field.key]?.value ?? '';
    }
    return values;
  }

  async function applyProfileEdit() {
    const shipment = selectedProfileShipment();
    const base = shipment ? baseProfileFor(shipment) : null;
    if (!shipment || !base) {
      setProfileStatus('Profiles are still loading. Try again in a moment.');
      return;
    }
    const edited = buildEditedProfile(base, readProfileEditorValues());
    state.editedProfiles.set(shipment.id, edited);
    setProfileStatus('Recomputing with the edited profile…');
    const report = await runShipment(shipment.id, {
      profile: edited,
      explanationMode: 'template',
    });
    if (!report) {
      setProfileStatus('Could not recompute this profile. Check the server and try again.');
      return;
    }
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
    const base = shipment ? baseProfileFor(shipment) : null;
    if (!shipment || !base) return;
    state.editedProfiles.delete(shipment.id);
    fillProfileInputs(base);
    setProfileStatus('Default profile restored. Recomputing…');
    if (state.reports.has(shipment.id)) {
      runShipment(shipment.id).then((report) => {
        if (report) setProfileStatus(`Default profile verdict: ${report.verdict}.`);
      });
    } else {
      setProfileStatus('Default profile restored. Evaluate the shipment to see the verdict.');
    }
  }

  async function loadProfiles() {
    try {
      const response = await fetch('/api/profiles', {
        headers: { accept: 'application/json' },
      });
      const data = await parseJsonResponse(response);
      if (!response.ok) {
        throw new Error(data?.error?.message || `HTTP ${response.status}`);
      }
      const profiles = Array.isArray(data?.profiles) ? data.profiles : [];
      if (profiles.length === 0) throw new Error('No product profiles were returned.');
      state.profiles = new Map(profiles.map((profile) => [profile.id, profile]));
      els.csvProfile.innerHTML = profiles
        .map(
          (profile) =>
            `<option value="${esc(profile.id)}">${esc(profile.name)} · ${esc(
              profile.allowedMinC,
            )}–${esc(profile.allowedMaxC)}°C</option>`,
        )
        .join('');
      const preferred = profiles.find((profile) => profile.id === 'vaccine-2-8');
      if (preferred) els.csvProfile.value = preferred.id;
      els.csvSubmit.disabled = false;
      syncProfileTarget();
    } catch (error) {
      els.csvProfile.innerHTML = '<option value="">Profiles unavailable</option>';
      els.csvSubmit.disabled = true;
      setCsvStatus(
        `Could not load product profiles. Start the server with npm start and reload. ${
          error instanceof Error ? error.message : ''
        }`,
      );
    }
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

  async function submitCsv(event) {
    event.preventDefault();
    if (state.csvBusy) return;
    setCsvError('');
    setCsvStatus('');

    const profileId = els.csvProfile.value;
    const csvText = els.csvText.value;
    if (!profileId) {
      setCsvError('Choose a product profile before evaluating the CSV.');
      return;
    }
    if (!csvText.trim()) {
      setCsvError('Paste a CSV or choose a .csv file before evaluating.');
      return;
    }

    setCsvBusy(true);
    try {
      const response = await fetch('/api/evaluate-csv', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ profileId, csvText }),
      });
      const data = await parseJsonResponse(response);
      if (!response.ok) {
        throw new Error(data?.error?.message || `Request failed (HTTP ${response.status}).`);
      }
      if (!data || !data.verdict || !data.explanation || !data.shipment?.id) {
        throw new Error('The server returned an incomplete report.');
      }

      state.uploads.set(data.shipment.id, uploadSummaryFromReport(data));
      state.reports.set(data.shipment.id, data);
      state.activeId = data.shipment.id;
      renderResults();
      renderBatch();
      setCsvStatus(
        `Evaluated ${data.dataQuality?.readingCount ?? 0} readings · verdict ${data.verdict}.`,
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

  async function loadShipments() {
    els.runAll.disabled = true;
    try {
      const response = await fetch('/api/shipments', {
        headers: { accept: 'application/json' },
      });
      const data = await parseJsonResponse(response);
      if (!response.ok) {
        throw new Error(data?.error?.message || `HTTP ${response.status}`);
      }
      const shipments = Array.isArray(data?.shipments) ? data.shipments : [];
      if (shipments.length === 0) {
        throw new Error('No built-in shipments were returned.');
      }
      state.shipments = shipments;
      renderShipmentCards();
      syncProfileTarget();
      els.runAll.textContent = runAllLabel(false);
      els.runAll.disabled = false;
    } catch (error) {
      els.grid.innerHTML = `<p class="loading">Could not load the built-in shipments. Start the server with <code>npm start</code> and reload. ${esc(
        error instanceof Error ? error.message : '',
      )}</p>`;
    }
  }

  els.grid.addEventListener('click', (event) => {
    const runButton = event.target.closest('[data-run]');
    if (runButton) {
      runShipment(runButton.dataset.run).then((report) => {
        if (report) scrollToResults();
      });
      return;
    }
    const openButton = event.target.closest('[data-open]');
    if (openButton) openReport(openButton.dataset.open);
  });

  els.runAll.addEventListener('click', runAllShipments);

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
    focusReportTab(tab.dataset.reportTab);
  });

  els.wellknownButton.addEventListener('click', loadWellknown);
  els.csvForm.addEventListener('submit', submitCsv);
  els.csvFile.addEventListener('change', handleCsvFile);
  els.csvClear.addEventListener('click', clearCsv);
  els.batchSection.addEventListener('click', (event) => {
    const button = event.target.closest('[data-open]');
    if (button) openReport(button.dataset.open);
  });

  els.profileTarget.addEventListener('change', () => {
    const shipment = selectedProfileShipment();
    if (!shipment) return;
    const profile = state.editedProfiles.get(shipment.id) ?? baseProfileFor(shipment);
    fillProfileInputs(profile);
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
    state.profileTimer = setTimeout(applyProfileEdit, 350);
  });

  els.profileReset.addEventListener('click', resetProfileEdit);

  loadShipments();
  loadProfiles();
  loadWellknown();
