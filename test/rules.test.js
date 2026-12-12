import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGINE_VERSION,
  VERDICT,
  durationText,
  evaluateShipment,
} from '../lib/rules.js';
import {
  profiles,
  shipments,
  shipmentsById,
} from '../data/fixtures.js';

const DEMO_START_MS = Date.parse('2026-12-08T00:00:00.000Z');

function evaluate(id) {
  const shipment = shipmentsById[id];
  return evaluateShipment(shipment, profiles[shipment.productProfileId]);
}

function baseShipment(id = 'clean-vaccine') {
  return structuredClone(shipmentsById[id]);
}

function minuteOf(reading) {
  return (Date.parse(reading.t) - DEMO_START_MS) / 60000;
}

function setTemps(shipment, predicate, tempC) {
  return {
    ...shipment,
    readings: shipment.readings.map((reading) =>
      predicate(minuteOf(reading), reading) ? { ...reading, tempC } : reading,
    ),
  };
}

test('clean vaccine shipment is KEEP with complete data and full confidence', () => {
  const report = evaluate('clean-vaccine');

  assert.equal(report.verdict, VERDICT.KEEP);
  assert.equal(report.confidence, 100);
  assert.equal(report.dataQuality.ok, true);
  assert.equal(report.dataQuality.readingCount, 49);
  assert.equal(report.dataQuality.expectedReadingCount, 49);
  assert.equal(report.dataQuality.gaps.length, 0);
  assert.equal(report.dataQuality.faults, 0);
  assert.equal(report.excursion.totalMinutes, 0);
  assert.equal(report.excursion.highMinutes, 0);
  assert.equal(report.excursion.lowMinutes, 0);
  assert.equal(report.excursion.freezeMinutes, 0);
  assert.equal(report.excursion.peakC, 5.5);
  assert.equal(report.excursion.minC, 3.6);
  assert.equal(report.dataMode, 'mock');
  assert.equal(report.dataLabel, 'SIMULATED DEMO DATA');
  assert.equal(report.engine.version, ENGINE_VERSION);
  assert.equal(report.engine.timezone, 'UTC');
  assert.ok(report.rationale.includes('stayed within 2–8°C'));
  assert.ok(report.recommendedNextStep.includes('Release the shipment'));
  assert.ok(report.evidence.some((item) => item.type === 'range' && item.severity === 'info'));
  assert.ok(report.evidence.some((item) => item.title === 'Logger data complete'));
});

test('insulin heat excursion is QUARANTINE with 3 hours of evidence at 14°C', () => {
  const report = evaluate('excursion-insulin');

  assert.equal(report.verdict, VERDICT.QUARANTINE);
  assert.equal(report.confidence, 100);
  assert.equal(report.dataQuality.ok, true);
  assert.equal(report.excursion.totalMinutes, 180);
  assert.equal(report.excursion.highMinutes, 180);
  assert.equal(report.excursion.lowMinutes, 0);
  assert.equal(report.excursion.peakC, 14);

  assert.equal(report.excursion.highSegments.length, 1);
  const segment = report.excursion.highSegments[0];
  assert.equal(segment.start, '2026-12-08T10:00:00.000Z');
  assert.equal(segment.end, '2026-12-08T13:00:00.000Z');
  assert.equal(segment.minutes, 180);
  assert.equal(segment.peakC, 14);

  const evidence = report.evidence.find((item) => item.type === 'excursion');
  assert.ok(evidence);
  assert.equal(evidence.severity, 'warning');
  assert.equal(evidence.minutes, 180);
  assert.ok(evidence.message.includes('3 h'));
  assert.ok(evidence.message.includes('14°C'));
  assert.ok(evidence.message.includes('10:00'));
  assert.ok(evidence.message.includes('13:00'));
  assert.ok(report.rationale.includes('30 min allowance'));
  assert.ok(report.rationale.includes('Recorded peak 14°C'));
  assert.ok(report.recommendedNextStep.includes('pharmacist or quality lead'));
});

test('five-hour logger gap is NEEDS REVIEW and never KEEP', () => {
  const report = evaluate('gap-chilled-food');

  assert.equal(report.verdict, VERDICT.NEEDS_REVIEW);
  assert.notEqual(report.verdict, VERDICT.KEEP);
  assert.equal(report.confidence, 65);
  assert.ok(report.confidence < 80);
  assert.equal(report.dataQuality.ok, false);
  assert.equal(report.dataQuality.readingCount, 40);
  assert.equal(report.dataQuality.gaps.length, 1);
  assert.equal(report.dataQuality.gaps[0].minutes, 300);
  assert.equal(report.dataQuality.gapMinutes, 300);
  assert.equal(report.excursion.totalMinutes, 0);
  assert.equal(report.excursion.peakC, 3.2);

  const gapEvidence = report.evidence.find((item) => item.type === 'gap');
  assert.ok(gapEvidence);
  assert.ok(gapEvidence.message.includes('5 h'));
  assert.ok(gapEvidence.message.includes('unverifiable'));
  assert.ok(report.rationale.includes('prevents a safe KEEP'));
  assert.ok(report.rationale.includes('logger_gap'));
  assert.ok(report.recommendedNextStep.includes('Do not release'));
});

test('missing or unverifiable data never returns KEEP', async (t) => {
  const base = baseShipment();
  const profile = profiles['vaccine-2-8'];

  const variants = {
    'no readings at all': { ...base, readings: [] },
    'sensor fault with a missing temperature': {
      ...base,
      readings: base.readings.map((reading, index) =>
        index === 20 ? { t: reading.t, tempC: null } : reading,
      ),
    },
    'invalid timestamp': {
      ...base,
      readings: base.readings.map((reading, index) =>
        index === 20 ? { t: 'not-a-date', tempC: 4.1 } : reading,
      ),
    },
    'duplicate timestamp': {
      ...base,
      readings: [...base.readings, { t: base.readings[0].t, tempC: 9.5 }],
    },
    'logger coverage starts late': {
      ...base,
      readings: base.readings.slice(3),
    },
    'every reading is a sensor fault': {
      ...base,
      readings: base.readings.map((reading) => ({ t: reading.t, tempC: null })),
    },
  };

  for (const [name, shipment] of Object.entries(variants)) {
    await t.test(name, () => {
      const report = evaluateShipment(shipment, profile);
      assert.equal(report.verdict, VERDICT.NEEDS_REVIEW, `${name}: verdict`);
      assert.notEqual(report.verdict, VERDICT.KEEP, `${name}: must not KEEP`);
      assert.equal(report.dataQuality.ok, false, `${name}: data quality`);
      assert.ok(report.confidence < 80 || !report.dataQuality.ok, `${name}: confidence`);
      assert.ok(report.confidence >= 0 && report.confidence <= 100, `${name}: confidence range`);
    });
  }

  const duplicate = evaluateShipment(variants['duplicate timestamp'], profile);
  assert.equal(duplicate.confidence, 80);
  assert.equal(duplicate.dataQuality.duplicateCount, 1);
  assert.equal(duplicate.excursion.peakC, 5.5, 'duplicate value must not affect the excursion');

  const faulty = evaluateShipment(variants['sensor fault with a missing temperature'], profile);
  assert.equal(faulty.confidence, 70);
  assert.equal(faulty.dataQuality.faults, 1);
  assert.ok(faulty.dataQuality.faultReadings[0].reason.includes('missing'));
});

test('a documented freeze is QUARANTINE even when total excursion time is under the time limit', () => {
  const shipment = setTemps(
    baseShipment(),
    (minute) => minute === 600,
    -1,
  );
  const report = evaluateShipment(shipment, profiles['vaccine-2-8']);

  assert.equal(report.verdict, VERDICT.QUARANTINE);
  assert.equal(report.confidence, 100);
  assert.equal(report.excursion.totalMinutes, 30);
  assert.equal(report.excursion.lowMinutes, 30);
  assert.equal(report.excursion.freezeMinutes, 30);
  assert.ok(report.excursion.lowSegments.length >= 1);
  assert.ok(report.excursion.freezeSegments.length >= 1);
  assert.ok(report.evidence.some((item) => item.type === 'freeze' && item.minutes === 30));
  assert.ok(report.rationale.includes('freeze allowance'));
});

test('excursion beyond the discard time threshold is DISCARD', () => {
  const base = baseShipment();
  const shipment = setTemps(
    base,
    (minute) => minute >= 600 && minute <= 870,
    14,
  );
  const report = evaluateShipment(shipment, profiles['insulin-2-8']);

  assert.equal(report.verdict, VERDICT.DISCARD);
  assert.equal(report.confidence, 100);
  assert.equal(report.excursion.totalMinutes, 300);
  assert.equal(report.excursion.highSegments[0].minutes, 300);
  assert.equal(report.excursion.highSegments[0].start, '2026-12-08T10:00:00.000Z');
  assert.equal(report.excursion.highSegments[0].end, '2026-12-08T15:00:00.000Z');

  const evidence = report.evidence.find((item) => item.type === 'excursion');
  assert.equal(evidence.severity, 'critical');
  assert.ok(report.rationale.includes('discard threshold'));
  assert.ok(report.recommendedNextStep.includes('Do not distribute'));
});

test('a peak above the discard peak is DISCARD even without a long excursion', () => {
  const shipment = setTemps(
    baseShipment(),
    (minute) => minute === 600,
    26,
  );
  const report = evaluateShipment(shipment, profiles['insulin-2-8']);

  assert.equal(report.verdict, VERDICT.DISCARD);
  assert.equal(report.excursion.peakC, 26);
  assert.equal(report.excursion.totalMinutes, 30);
  assert.ok(report.rationale.includes('26°C'));
  assert.ok(report.rationale.includes('25°C discard peak'));
});

test('a proven discard is not hidden by missing logger data', () => {
  const base = baseShipment();
  const withHeat = setTemps(
    base,
    (minute) => minute >= 600 && minute <= 870,
    14,
  );
  const withHeatAndGap = {
    ...withHeat,
    readings: withHeat.readings.filter((reading) => {
      const minute = minuteOf(reading);
      return !(minute >= 150 && minute <= 270);
    }),
  };

  const report = evaluateShipment(withHeatAndGap, profiles['insulin-2-8']);

  assert.equal(report.dataQuality.gaps.length, 1);
  assert.equal(report.dataQuality.gaps[0].minutes, 180);
  assert.equal(report.confidence, 65);
  assert.equal(report.dataQuality.ok, false);
  assert.equal(report.verdict, VERDICT.DISCARD);
  assert.ok(report.rationale.includes('discard threshold'));
  assert.ok(report.evidence.some((item) => item.type === 'gap'));
});

test('an invalid product profile fails closed to NEEDS REVIEW', () => {
  const report = evaluateShipment(baseShipment(), null);

  assert.equal(report.verdict, VERDICT.NEEDS_REVIEW);
  assert.equal(report.confidence, 0);
  assert.equal(report.dataQuality.ok, false);
  assert.equal(report.dataQuality.issues[0].code, 'invalid_profile');
  assert.ok(report.rationale.includes('invalid_profile'));
});

test('KEEP is only emitted when data is complete, confidence is sufficient, and no excursion exists', () => {
  for (const shipment of shipments) {
    const report = evaluateShipment(shipment, profiles[shipment.productProfileId]);
    assert.ok(
      [VERDICT.KEEP, VERDICT.QUARANTINE, VERDICT.DISCARD, VERDICT.NEEDS_REVIEW].includes(
        report.verdict,
      ),
    );
    assert.ok(Number.isInteger(report.confidence));
    assert.ok(report.confidence >= 0 && report.confidence <= 100);
    assert.ok(report.recommendedNextStep.length > 0);
    assert.equal(report.dataMode, 'mock');
    assert.equal(report.dataLabel, 'SIMULATED DEMO DATA');

    if (report.verdict === VERDICT.KEEP) {
      assert.equal(report.dataQuality.ok, true);
      assert.ok(report.confidence >= 80);
      assert.equal(report.excursion.totalMinutes, 0);
      assert.equal(report.excursion.freezeMinutes, 0);
    }
    if (report.verdict === VERDICT.QUARANTINE || report.verdict === VERDICT.NEEDS_REVIEW) {
      assert.notEqual(report.dataMode, 'live');
    }
  }
});

test('evaluation is deterministic and does not mutate the shipment input', () => {
  const shipment = baseShipment('excursion-insulin');
  const before = JSON.stringify(shipment);
  const profile = profiles['insulin-2-8'];

  const first = evaluateShipment(shipment, profile);
  const second = evaluateShipment(shipment, profile);

  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(shipment), before);
});

test('duration text is stable for the demo thresholds', () => {
  assert.equal(durationText(0), '0 min');
  assert.equal(durationText(30), '30 min');
  assert.equal(durationText(60), '1 h');
  assert.equal(durationText(180), '3 h');
  assert.equal(durationText(300), '5 h');
});
test('a severe six-hour chilled-food excursion is DISCARD with critical evidence', () => {
  const report = evaluate('discard-chilled-food');

  assert.equal(report.verdict, VERDICT.DISCARD);
  assert.equal(report.confidence, 100);
  assert.equal(report.dataQuality.ok, true);
  assert.equal(report.excursion.totalMinutes, 360);
  assert.equal(report.excursion.highMinutes, 360);
  assert.equal(report.excursion.peakC, 15);
  assert.equal(report.excursion.highSegments.length, 1);
  assert.equal(report.excursion.highSegments[0].start, '2026-12-08T06:00:00.000Z');
  assert.equal(report.excursion.highSegments[0].end, '2026-12-08T12:00:00.000Z');
  assert.equal(report.excursion.highSegments[0].minutes, 360);

  const evidence = report.evidence.find((item) => item.type === 'excursion');
  assert.ok(evidence);
  assert.equal(evidence.severity, 'critical');
  assert.ok(evidence.message.includes('15°C'));
  assert.ok(report.rationale.includes('discard condition'));
  assert.ok(report.rationale.includes('3 h discard threshold'));
  assert.ok(report.recommendedNextStep.includes('Do not distribute'));
});
