export const ENGINE_VERSION = '1.0.0';

export const VERDICT = Object.freeze({
  KEEP: 'KEEP',
  QUARANTINE: 'QUARANTINE',
  DISCARD: 'DISCARD',
  NEEDS_REVIEW: 'NEEDS REVIEW',
});

export const NEXT_STEPS = Object.freeze({
  KEEP: 'Release the shipment. Retain the logger file and this report in the quality record.',
  QUARANTINE:
    'Hold the shipment in a secure, monitored area and route this evidence to the pharmacist or quality lead for a release decision.',
  DISCARD:
    'Do not distribute. Segregate the shipment and follow the site disposal and notification SOP.',
  'NEEDS REVIEW':
    'Do not release. Recover the missing logger data or perform a manual temperature assessment; pharmacist or quality review is required.',
});

const PROFILE_NUMERIC_FIELDS = [
  'allowedMinC',
  'allowedMaxC',
  'maxExcursionMinutes',
  'discardExcursionMinutes',
  'discardPeakC',
  'freezeThresholdC',
  'maxFreezeMinutes',
  'discardFreezeMinutes',
  'maxGapMinutes',
  'expectedIntervalMinutes',
];

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function roundInt(value) {
  return Math.round(value);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function toIso(ms) {
  return new Date(ms).toISOString();
}

export function durationText(minutes) {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
}

function timeRange(startIso, endIso) {
  if (!startIso || !endIso) return 'unknown time window';
  return `${formatUtc(startIso)} to ${formatUtc(endIso)} UTC`;
}

function formatUtc(iso) {
  return new Date(iso).toISOString().slice(0, 16).replace('T', ' ');
}

function validateProfile(profile) {
  const errors = [];
  if (!profile || typeof profile !== 'object') {
    return ['A product profile is required.'];
  }

  for (const field of PROFILE_NUMERIC_FIELDS) {
    if (!isFiniteNumber(profile[field])) {
      errors.push(`Product profile field "${field}" is missing or is not a number.`);
    }
  }
  if (errors.length) return errors;

  if (profile.allowedMinC >= profile.allowedMaxC) {
    errors.push('The allowed temperature range minimum must be below the maximum.');
  }
  if (profile.maxExcursionMinutes < 0 || profile.discardExcursionMinutes < 0) {
    errors.push('Excursion limits cannot be negative.');
  }
  if (profile.discardExcursionMinutes < profile.maxExcursionMinutes) {
    errors.push('The discard excursion limit must be at least the allowed excursion limit.');
  }
  if (profile.discardPeakC <= profile.allowedMaxC) {
    errors.push('The discard peak must be above the allowed maximum temperature.');
  }
  if (profile.freezeThresholdC >= profile.allowedMinC) {
    errors.push('The freeze threshold must be below the allowed minimum temperature.');
  }
  if (profile.maxFreezeMinutes < 0 || profile.discardFreezeMinutes < 0) {
    errors.push('Freeze limits cannot be negative.');
  }
  if (profile.discardFreezeMinutes < profile.maxFreezeMinutes) {
    errors.push('The discard freeze limit must be at least the allowed freeze limit.');
  }
  if (profile.maxGapMinutes <= 0 || profile.expectedIntervalMinutes <= 0) {
    errors.push('Logger gap and sampling interval limits must be positive.');
  }
  if (profile.expectedIntervalMinutes > profile.maxGapMinutes) {
    errors.push('The expected sampling interval cannot exceed the maximum allowed gap.');
  }

  return errors;
}

function addIssue(ctx, code, message, penalty, extra = {}) {
  ctx.issues.push({ code, message, penalty, ...extra });
  ctx.evidence.push({
    type: 'data',
    code,
    severity: 'warning',
    title: 'Data quality',
    message,
    start: extra.start ?? null,
    end: extra.end ?? null,
    minutes: extra.minutes ?? null,
  });
}

function addEvidence(ctx, item) {
  ctx.evidence.push(item);
}

function aggregateSegments(segments) {
  const merged = [];
  for (const segment of segments) {
    const previous = merged[merged.length - 1];
    if (previous && previous.endMs === segment.startMs) {
      previous.endMs = segment.endMs;
      previous.end = segment.end;
      previous.minutes += segment.minutes;
      previous.peakC = Math.max(previous.peakC, segment.tempC);
      previous.minC = Math.min(previous.minC, segment.tempC);
      previous.sampleCount += 1;
    } else {
      merged.push({
        startMs: segment.startMs,
        endMs: segment.endMs,
        start: segment.start,
        end: segment.end,
        minutes: segment.minutes,
        peakC: segment.tempC,
        minC: segment.tempC,
        sampleCount: 1,
      });
    }
  }
  return merged.map((segment) => ({
    start: segment.start,
    end: segment.end,
    minutes: roundInt(segment.minutes),
    peakC: round1(segment.peakC),
    minC: round1(segment.minC),
    sampleCount: segment.sampleCount,
  }));
}

function shipmentSummary(shipment) {
  return {
    id: shipment?.id ?? 'unknown',
    label: shipment?.label ?? 'Unnamed shipment',
    productName: shipment?.productName ?? null,
    lot: shipment?.lot ?? null,
    carrier: shipment?.carrier ?? null,
    origin: shipment?.origin ?? null,
    destination: shipment?.destination ?? null,
    loggerId: shipment?.loggerId ?? null,
    expectedStart: shipment?.expectedStart ?? null,
    expectedEnd: shipment?.expectedEnd ?? null,
    dataMode: shipment?.dataMode ?? 'unknown',
    isSynthetic: shipment?.dataMode === 'mock',
  };
}

function normalizeReadings(rawReadings) {
  return rawReadings.map((reading, index) => {
    const rawTime = typeof reading?.t === 'string' ? reading.t : null;
    const ms = rawTime ? Date.parse(rawTime) : Number.NaN;
    const hasTime = Number.isFinite(ms);
    const hasTemp = isFiniteNumber(reading?.tempC);
    const fault = reading?.fault === true || !hasTime || !hasTemp;

    let faultReason = null;
    if (reading?.fault === true) faultReason = 'logger flagged a sensor fault';
    else if (!hasTime) faultReason = 'timestamp is missing or invalid';
    else if (!hasTemp) faultReason = 'temperature is missing or not numeric';

    return {
      t: hasTime ? toIso(ms) : rawTime,
      ms: hasTime ? ms : null,
      tempC: hasTemp ? round1(reading.tempC) : null,
      fault,
      faultReason,
      sourceIndex: index,
    };
  });
}

function makeRationale({ verdict, provenExcursion, provenDiscard, ctx, confidence, dataQuality }) {
  const { profile, excursion } = ctx;
  const outOfRange = excursion.totalMinutes;
  const issueCount = dataQuality.issues.length;

  if (verdict === VERDICT.DISCARD) {
    const reasons = [];
    if (outOfRange > profile.discardExcursionMinutes) {
      reasons.push(
        `${durationText(outOfRange)} out of range exceeds the ${durationText(
          profile.discardExcursionMinutes,
        )} discard threshold`,
      );
    }
    if (excursion.peakC > profile.discardPeakC) {
      reasons.push(`peak ${round1(excursion.peakC)}°C exceeds the ${profile.discardPeakC}°C discard peak`);
    }
    if (excursion.freezeMinutes > profile.discardFreezeMinutes) {
      reasons.push(
        `${durationText(excursion.freezeMinutes)} at or below ${profile.freezeThresholdC}°C exceeds the freeze discard threshold`,
      );
    }
    return `Recorded evidence meets a discard condition: ${reasons.join('; ')}.`;
  }

  if (verdict === VERDICT.NEEDS_REVIEW) {
    const issueCodes = dataQuality.issues.map((issue) => issue.code).join(', ');
    const excursionNote = provenExcursion
      ? ' A recorded excursion also exceeds the product limit.'
      : '';
    if (issueCount > 0) {
      return `Fail-closed review: ${issueCount} data-quality issue${
        issueCount === 1 ? '' : 's'
      } ${issueCount === 1 ? 'prevents' : 'prevent'} a safe KEEP (${issueCodes}).${excursionNote}`;
    }
    return `Confidence is ${confidence}%, below the 80% safety threshold, so the data cannot support KEEP.`;
  }

  if (verdict === VERDICT.QUARANTINE) {
    const reasons = [];
    if (outOfRange > profile.maxExcursionMinutes) {
      reasons.push(
        `${durationText(outOfRange)} out of range exceeds the ${durationText(
          profile.maxExcursionMinutes,
        )} allowance`,
      );
    }
    if (excursion.freezeMinutes > profile.maxFreezeMinutes) {
      reasons.push(
        `${durationText(excursion.freezeMinutes)} at or below ${profile.freezeThresholdC}°C exceeds the ${durationText(
          profile.maxFreezeMinutes,
        )} freeze allowance`,
      );
    }
    return `Excursion beyond the product profile: ${reasons.join('; ')}. Recorded peak ${
      excursion.peakC ?? 'n/a'
    }°C.`;
  }

  if (provenDiscard) return 'A discard condition was met.';
  return `All ${dataQuality.readingCount} usable readings stayed within ${profile.allowedMinC}–${profile.allowedMaxC}°C, with no gaps, sensor faults, or missing coverage.`;
}

function buildEvidence(ctx, provenDiscard, provenExcursion) {
  const { profile, excursion, dataQuality, issues } = ctx;
  const severity = provenDiscard ? 'critical' : 'warning';

  for (const segment of excursion.highSegments) {
    addEvidence(ctx, {
      type: 'excursion',
      direction: 'high',
      severity,
      title: provenDiscard ? 'Discard-level heat excursion' : 'High-temperature excursion',
      message: `Readings reached ${segment.peakC}°C for ${durationText(
        segment.minutes,
      )} above the ${profile.allowedMaxC}°C limit (${timeRange(segment.start, segment.end)}).`,
      start: segment.start,
      end: segment.end,
      minutes: segment.minutes,
      peakC: segment.peakC,
    });
  }

  for (const segment of excursion.lowSegments) {
    addEvidence(ctx, {
      type: 'excursion',
      direction: 'low',
      severity,
      title: provenDiscard ? 'Discard-level cold excursion' : 'Low-temperature excursion',
      message: `Readings fell to ${segment.minC}°C for ${durationText(
        segment.minutes,
      )} below the ${profile.allowedMinC}°C limit (${timeRange(segment.start, segment.end)}).`,
      start: segment.start,
      end: segment.end,
      minutes: segment.minutes,
      peakC: segment.minC,
    });
  }

  const freezeSeverity = excursion.freezeMinutes > profile.discardFreezeMinutes ? 'critical' : 'warning';
  for (const segment of excursion.freezeSegments) {
    addEvidence(ctx, {
      type: 'freeze',
      direction: 'freeze',
      severity: freezeSeverity,
      title: 'Freeze event',
      message: `Temperature was at or below the ${profile.freezeThresholdC}°C freeze threshold for ${durationText(
        segment.minutes,
      )} (${timeRange(segment.start, segment.end)}).`,
      start: segment.start,
      end: segment.end,
      minutes: segment.minutes,
      peakC: segment.minC,
    });
  }

  if (issues.length === 0 && !provenExcursion) {
    addEvidence(ctx, {
      type: 'range',
      direction: 'in-range',
      severity: 'info',
      title: 'Within allowed range',
      message: `All ${dataQuality.readingCount} usable readings stayed within ${profile.allowedMinC}–${profile.allowedMaxC}°C.`,
      start: dataQuality.coverage?.firstReadingAt ?? null,
      end: dataQuality.coverage?.lastReadingAt ?? null,
      minutes: dataQuality.windowMinutes,
      peakC: excursion.peakC,
    });
  } else if (issues.length > 0 && !provenExcursion) {
    addEvidence(ctx, {
      type: 'range',
      direction: 'in-range',
      severity: 'info',
      title: 'Recorded readings within range',
      message: `Every usable reading was within ${profile.allowedMinC}–${profile.allowedMaxC}°C, but data completeness issues prevent a KEEP.`,
      start: dataQuality.coverage?.firstReadingAt ?? null,
      end: dataQuality.coverage?.lastReadingAt ?? null,
      minutes: dataQuality.windowMinutes,
      peakC: excursion.peakC,
    });
  }

  if (dataQuality.ok) {
    addEvidence(ctx, {
      type: 'data',
      severity: 'info',
      title: 'Logger data complete',
      message:
        'No logger gaps, sensor faults, duplicate timestamps, or missing coverage were detected.',
      start: dataQuality.coverage?.firstReadingAt ?? null,
      end: dataQuality.coverage?.lastReadingAt ?? null,
      minutes: dataQuality.windowMinutes,
    });
  }
}

function finish(ctx) {
  const { profile, profileValid, dataQuality, excursion, issues } = ctx;
  const confidence = clamp(
    100 - issues.reduce((total, issue) => total + issue.penalty, 0),
    0,
    100,
  );

  const provenDiscard =
    profileValid &&
    (excursion.totalMinutes > profile.discardExcursionMinutes ||
      (excursion.peakC !== null && excursion.peakC > profile.discardPeakC) ||
      excursion.freezeMinutes > profile.discardFreezeMinutes);

  const provenExcursion =
    profileValid &&
    (excursion.totalMinutes > profile.maxExcursionMinutes ||
      excursion.freezeMinutes > profile.maxFreezeMinutes);

  let verdict;
  if (!profileValid) {
    verdict = VERDICT.NEEDS_REVIEW;
  } else if (provenDiscard) {
    verdict = VERDICT.DISCARD;
  } else if (!dataQuality.ok || confidence < 80) {
    verdict = VERDICT.NEEDS_REVIEW;
  } else if (provenExcursion) {
    verdict = VERDICT.QUARANTINE;
  } else {
    verdict = VERDICT.KEEP;
  }

  if (profileValid) buildEvidence(ctx, provenDiscard, provenExcursion);

  const rationale = makeRationale({
    verdict,
    provenExcursion,
    provenDiscard,
    ctx,
    confidence,
    dataQuality,
  });

  const sortedEvidence = [...ctx.evidence].sort((a, b) => {
    const aMs = a.start ? Date.parse(a.start) : Number.POSITIVE_INFINITY;
    const bMs = b.start ? Date.parse(b.start) : Number.POSITIVE_INFINITY;
    if (aMs === bMs) return 0;
    return aMs - bMs;
  });

  const sortedReadings = [...ctx.readings].sort((a, b) => {
    if (a.ms === null && b.ms === null) return a.sourceIndex - b.sourceIndex;
    if (a.ms === null) return 1;
    if (b.ms === null) return -1;
    return a.ms - b.ms;
  });

  return {
    engine: {
      name: 'ColdChain Guardian deterministic rules',
      version: ENGINE_VERSION,
      deterministic: true,
      timezone: 'UTC',
      outOfRangeMethod:
        'forward-hold: each usable reading is held until the next usable reading; segments longer than the max gap are excluded and flagged',
    },
    dataMode: ctx.shipment?.dataMode ?? 'unknown',
    dataLabel: DATA_LABELS[ctx.shipment?.dataMode] ?? 'UNVERIFIED DATA MODE',
    shipment: shipmentSummary(ctx.shipment),
    profile: profileValid ? { ...profile } : (ctx.profile ?? {}),
    verdict,
    confidence,
    rationale,
    recommendedNextStep: NEXT_STEPS[verdict],
    excursion: {
      totalMinutes: roundInt(excursion.totalMinutes),
      highMinutes: roundInt(excursion.highMinutes),
      lowMinutes: roundInt(excursion.lowMinutes),
      freezeMinutes: roundInt(excursion.freezeMinutes),
      peakC: excursion.peakC === null ? null : round1(excursion.peakC),
      minC: excursion.minC === null ? null : round1(excursion.minC),
      highSegments: excursion.highSegments,
      lowSegments: excursion.lowSegments,
      freezeSegments: excursion.freezeSegments,
    },
    dataQuality,
    evidence: sortedEvidence,
    readings: sortedReadings.map((reading) => ({
      t: reading.t,
      tempC: reading.tempC,
      fault: reading.fault,
      faultReason: reading.faultReason,
    })),
  };
}

const DATA_LABELS = Object.freeze({
  mock: 'SIMULATED DEMO DATA',
  upload: 'UPLOADED LOGGER DATA',
});

export function evaluateShipment(shipment, profile) {
  const ctx = {
    shipment: shipment ?? {},
    profile: profile ?? {},
    profileValid: false,
    evidence: [],
    issues: [],
    readings: [],
    gaps: [],
    highSegments: [],
    lowSegments: [],
    freezeSegments: [],
    excursion: {
      totalMinutes: 0,
      highMinutes: 0,
      lowMinutes: 0,
      freezeMinutes: 0,
      peakC: null,
      minC: null,
      highSegments: [],
      lowSegments: [],
      freezeSegments: [],
    },
    dataQuality: {
      ok: false,
      issues: [],
      readingCount: 0,
      expectedReadingCount: null,
      gapMinutes: 0,
      gaps: [],
      duplicateCount: 0,
      faults: 0,
      faultReadings: [],
      coverage: null,
      windowMinutes: null,
    },
  };

  const profileErrors = validateProfile(profile);
  if (profileErrors.length) {
    profileErrors.forEach((message) =>
      addIssue(ctx, 'invalid_profile', message, 100),
    );
    ctx.dataQuality.issues = ctx.issues;
    return finish(ctx);
  }
  ctx.profileValid = true;

  const rawReadings = Array.isArray(shipment?.readings) ? shipment.readings : [];
  if (rawReadings.length === 0) {
    addIssue(
      ctx,
      'no_readings',
      'No logger readings were supplied, so the shipment cannot be verified.',
      100,
    );
    ctx.dataQuality.issues = ctx.issues;
    return finish(ctx);
  }

  ctx.readings = normalizeReadings(rawReadings);
  const faultReadings = ctx.readings.filter((reading) => reading.fault);
  ctx.dataQuality.faults = faultReadings.length;
  ctx.dataQuality.faultReadings = faultReadings.slice(0, 12).map((reading) => ({
    t: reading.t,
    reason: reading.faultReason,
  }));

  if (faultReadings.length > 0) {
    addIssue(
      ctx,
      'sensor_fault',
      `${faultReadings.length} reading${faultReadings.length === 1 ? '' : 's'} could not be verified because of a sensor fault, an invalid timestamp, or a missing temperature.`,
      30,
      {
        start: faultReadings[0].t,
        end: faultReadings[faultReadings.length - 1].t,
      },
    );
  }

  const validReadings = ctx.readings.filter((reading) => !reading.fault);
  if (validReadings.length === 0) {
    addIssue(
      ctx,
      'no_usable_readings',
      'No usable readings remain after validation, so no temperature conclusion is possible.',
      100,
    );
    ctx.dataQuality.issues = ctx.issues;
    return finish(ctx);
  }

  const seen = new Set();
  const analysisReadings = [];
  for (const reading of validReadings) {
    if (seen.has(reading.ms)) {
      ctx.dataQuality.duplicateCount += 1;
      continue;
    }
    seen.add(reading.ms);
    analysisReadings.push(reading);
  }

  if (ctx.dataQuality.duplicateCount > 0) {
    addIssue(
      ctx,
      'duplicate_timestamp',
      `${ctx.dataQuality.duplicateCount} duplicate reading timestamp${
        ctx.dataQuality.duplicateCount === 1 ? '' : 's'
      } found; the ambiguous duplicate values were excluded from the calculation.`,
      20,
    );
  }

  analysisReadings.sort((a, b) => a.ms - b.ms);
  ctx.dataQuality.readingCount = analysisReadings.length;

  const first = analysisReadings[0];
  const last = analysisReadings[analysisReadings.length - 1];
  const windowStartMs = Date.parse(shipment?.expectedStart);
  const windowEndMs = Date.parse(shipment?.expectedEnd);
  const windowValid =
    Number.isFinite(windowStartMs) &&
    Number.isFinite(windowEndMs) &&
    windowEndMs > windowStartMs;

  const allTemps = analysisReadings.map((reading) => reading.tempC);
  ctx.excursion.peakC = Math.max(...allTemps);
  ctx.excursion.minC = Math.min(...allTemps);

  if (!windowValid) {
    addIssue(
      ctx,
      'invalid_window',
      'The expected shipment window is missing or invalid, so full logger coverage cannot be verified.',
      30,
    );
  } else {
    const windowMinutes = (windowEndMs - windowStartMs) / 60000;
    ctx.dataQuality.windowMinutes = roundInt(windowMinutes);
    ctx.dataQuality.expectedReadingCount =
      Math.floor(windowMinutes / profile.expectedIntervalMinutes) + 1;

    const toleranceMinutes = profile.expectedIntervalMinutes;
    const lateStartMinutes = Math.max(0, (first.ms - windowStartMs) / 60000);
    const earlyEndMinutes = Math.max(0, (windowEndMs - last.ms) / 60000);

    ctx.dataQuality.coverage = {
      expectedStart: toIso(windowStartMs),
      expectedEnd: toIso(windowEndMs),
      firstReadingAt: first.t,
      lastReadingAt: last.t,
      lateStartMinutes: roundInt(lateStartMinutes),
      earlyEndMinutes: roundInt(earlyEndMinutes),
    };

    if (lateStartMinutes > toleranceMinutes) {
      addIssue(
        ctx,
        'coverage_start',
        `Logger coverage starts ${durationText(lateStartMinutes)} after the expected shipment window begins.`,
        25,
        { start: toIso(windowStartMs), end: first.t },
      );
    }
    if (earlyEndMinutes > toleranceMinutes) {
      addIssue(
        ctx,
        'coverage_end',
        `Logger coverage ends ${durationText(earlyEndMinutes)} before the expected shipment window ends.`,
        25,
        { start: last.t, end: toIso(windowEndMs) },
      );
    }
  }

  for (let index = 0; index < analysisReadings.length - 1; index += 1) {
    const current = analysisReadings[index];
    const next = analysisReadings[index + 1];
    const deltaMinutes = (next.ms - current.ms) / 60000;

    if (deltaMinutes > profile.maxGapMinutes) {
      const gap = {
        start: current.t,
        end: next.t,
        minutes: roundInt(deltaMinutes),
      };
      ctx.gaps.push(gap);
      ctx.excursion.gapMinutes = (ctx.excursion.gapMinutes ?? 0) + deltaMinutes;
      ctx.dataQuality.gapMinutes += deltaMinutes;
      addEvidence(ctx, {
        type: 'gap',
        severity: 'warning',
        title: 'Logger gap',
        message: `No readings for ${durationText(deltaMinutes)} between ${timeRange(
          current.t,
          next.t,
        )}. That interval is unverifiable and cannot support KEEP.`,
        start: current.t,
        end: next.t,
        minutes: roundInt(deltaMinutes),
      });
      continue;
    }

    const temp = current.tempC;
    if (temp > profile.allowedMaxC) {
      ctx.excursion.highMinutes += deltaMinutes;
      ctx.highSegments.push({
        startMs: current.ms,
        endMs: next.ms,
        start: current.t,
        end: next.t,
        minutes: deltaMinutes,
        tempC: temp,
      });
    } else if (temp < profile.allowedMinC) {
      ctx.excursion.lowMinutes += deltaMinutes;
      ctx.lowSegments.push({
        startMs: current.ms,
        endMs: next.ms,
        start: current.t,
        end: next.t,
        minutes: deltaMinutes,
        tempC: temp,
      });
    }

    if (temp <= profile.freezeThresholdC) {
      ctx.excursion.freezeMinutes += deltaMinutes;
      ctx.freezeSegments.push({
        startMs: current.ms,
        endMs: next.ms,
        start: current.t,
        end: next.t,
        minutes: deltaMinutes,
        tempC: temp,
      });
    }
  }

  ctx.dataQuality.gapMinutes = roundInt(ctx.dataQuality.gapMinutes);
  ctx.dataQuality.gaps = ctx.gaps;

  if (ctx.gaps.length > 0) {
    const penalty = Math.min(45, 35 + 5 * (ctx.gaps.length - 1));
    const totalGapMinutes = ctx.gaps.reduce((sum, gap) => sum + gap.minutes, 0);
    addIssue(
      ctx,
      'logger_gap',
      `${ctx.gaps.length} logger gap${
        ctx.gaps.length === 1 ? '' : 's'
      } totaling ${durationText(totalGapMinutes)} exceeds the ${durationText(
        profile.maxGapMinutes,
      )} maximum allowed gap.`,
      penalty,
    );
  }

  ctx.excursion.totalMinutes = ctx.excursion.highMinutes + ctx.excursion.lowMinutes;
  ctx.excursion.highSegments = aggregateSegments(ctx.highSegments);
  ctx.excursion.lowSegments = aggregateSegments(ctx.lowSegments);
  ctx.excursion.freezeSegments = aggregateSegments(ctx.freezeSegments);

  ctx.dataQuality.issues = ctx.issues;
  ctx.dataQuality.ok = ctx.issues.length === 0;

  return finish(ctx);
}