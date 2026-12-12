import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERDICT_RANK,
  keyEvidenceText,
  sortReportsBySeverity,
  summarizeReports,
} from '../public/batch.js';
import { evaluateShipment } from '../lib/rules.js';
import { profiles, shipments } from '../data/fixtures.js';

function fakeReport(verdict, confidence, label) {
  return { verdict, confidence, shipment: { id: label, label } };
}

test('batch sorting orders DISCARD, QUARANTINE, NEEDS REVIEW, then KEEP', () => {
  const reports = [
    fakeReport('KEEP', 100, 'A'),
    fakeReport('NEEDS REVIEW', 65, 'D'),
    fakeReport('DISCARD', 100, 'B'),
    fakeReport('QUARANTINE', 100, 'C'),
    fakeReport('NEEDS REVIEW', 80, 'E'),
  ];

  const sorted = sortReportsBySeverity(reports);
  assert.deepEqual(
    sorted.map((report) => `${report.verdict}:${report.shipment.label}`),
    ['DISCARD:B', 'QUARANTINE:C', 'NEEDS REVIEW:E', 'NEEDS REVIEW:D', 'KEEP:A'],
  );
  assert.equal(reports[0].shipment.label, 'A', 'input array must not be reordered');
  assert.deepEqual(VERDICT_RANK, {
    DISCARD: 0,
    QUARANTINE: 1,
    'NEEDS REVIEW': 2,
    KEEP: 3,
  });
});

test('batch summaries count every verdict and the total', () => {
  const summary = summarizeReports([
    fakeReport('KEEP', 100, 'A'),
    fakeReport('KEEP', 100, 'B'),
    fakeReport('DISCARD', 100, 'C'),
    fakeReport('NEEDS REVIEW', 65, 'D'),
    { verdict: 'UNKNOWN', confidence: 0, shipment: { label: 'E' } },
  ]);

  assert.equal(summary.total, 5);
  assert.deepEqual(summary.counts, {
    DISCARD: 1,
    QUARANTINE: 0,
    'NEEDS REVIEW': 1,
    KEEP: 2,
  });
  assert.deepEqual(summary.order, ['DISCARD', 'QUARANTINE', 'NEEDS REVIEW', 'KEEP']);
});

test('the four demo shipments sort in severity order and expose key evidence', () => {
  const reports = shipments.map((shipment) =>
    evaluateShipment(shipment, profiles[shipment.productProfileId]),
  );
  const sorted = sortReportsBySeverity(reports);

  assert.deepEqual(
    sorted.map((report) => report.shipment.id),
    ['discard-chilled-food', 'excursion-insulin', 'gap-chilled-food', 'clean-vaccine'],
  );
  assert.deepEqual(
    sorted.map((report) => report.verdict),
    ['DISCARD', 'QUARANTINE', 'NEEDS REVIEW', 'KEEP'],
  );

  const summary = summarizeReports(reports);
  assert.equal(summary.total, 4);
  assert.equal(summary.counts.DISCARD, 1);
  assert.equal(summary.counts.QUARANTINE, 1);
  assert.equal(summary.counts['NEEDS REVIEW'], 1);
  assert.equal(summary.counts.KEEP, 1);

  assert.match(keyEvidenceText(sorted[0]), /15°C/);
  assert.match(keyEvidenceText(sorted[1]), /14°C/);
  assert.match(keyEvidenceText(sorted[2]), /5 h/);
  assert.match(keyEvidenceText(sorted[3]), /49 usable readings/);
});
