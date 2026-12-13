import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateShipment } from '../lib/rules.js';
import { profiles, shipmentsById } from '../data/fixtures.js';
import {
  EVIDENCE_PACK_SCHEMA,
  buildEvidencePack,
  buildPrintableReportHtml,
  evidencePackJson,
  reportFilename,
} from '../public/report.js';

function cleanReport() {
  return evaluateShipment(
    shipmentsById['clean-vaccine'],
    profiles['vaccine-2-8'],
  );
}

const generatedAt = '2026-12-13T00:00:00.000Z';

test('the evidence pack is self-contained and keeps the mock data label', () => {
  const report = cleanReport();
  const pack = buildEvidencePack(report, { generatedAt });

  assert.equal(pack.schema, EVIDENCE_PACK_SCHEMA);
  assert.equal(pack.generatedAt, generatedAt);
  assert.equal(pack.tool.name, 'coldchain-guardian');
  assert.equal(pack.verdict, 'KEEP');
  assert.equal(pack.dataLabel, 'SIMULATED DEMO DATA');
  assert.equal(pack.shipment.id, 'clean-vaccine');
  assert.ok(pack.evidence.length > 0);
  assert.ok(pack.readings.length > 0);
  assert.equal(pack.profile.allowedMaxC, 8);

  const parsed = JSON.parse(evidencePackJson(report, { generatedAt }));
  assert.equal(parsed.schema, EVIDENCE_PACK_SCHEMA);
  assert.equal(parsed.generatedAt, generatedAt);
});

test('the printable report contains the verdict, evidence, label, and no scripts', () => {
  const html = buildPrintableReportHtml(cleanReport(), { generatedAt });

  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /ColdChain Guardian · verdict report/);
  assert.match(html, /KEEP/);
  assert.match(html, /Confidence:<\/strong> 100%/);
  assert.match(html, /SIMULATED DEMO DATA/);
  assert.match(html, /Evidence timeline/);
  assert.match(html, /Within allowed range/);
  assert.match(html, /2026-12-13T00:00:00.000Z/);
  assert.match(html, /@media print/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /https?:\/\//);
});

test('the printable report escapes untrusted report text', () => {
  const report = cleanReport();
  const hostile = {
    ...report,
    shipment: { ...report.shipment, label: '<img src=x onerror=alert(1)>' },
    evidence: [
      {
        ...report.evidence[0],
        title: '<script>alert(2)</script>',
        message: '<b>not bold</b>',
      },
    ],
  };
  const html = buildPrintableReportHtml(hostile, { generatedAt });

  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;script&gt;alert\(2\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>alert/);
});

test('uploaded reports are labelled as uploaded in the printable export', () => {
  const report = {
    ...cleanReport(),
    dataMode: 'upload',
    dataLabel: 'UPLOADED LOGGER DATA',
  };
  const html = buildPrintableReportHtml(report, { generatedAt });
  assert.match(html, /UPLOADED LOGGER DATA/);
  assert.match(html, /verify the source file/i);
  assert.doesNotMatch(html, /Simulated demo data\. Not a real patient/);
});

test('report filenames are sanitized', () => {
  const name = reportFilename(
    {
      verdict: 'NEEDS REVIEW',
      shipment: { id: '../../evil id<script>' },
    },
    'json',
  );
  assert.equal(name.includes('..'), false);
  assert.equal(name.includes('/'), false);
  assert.equal(name.includes('<'), false);
  assert.match(name, /^evil-id-script-NEEDS-REVIEW-coldchain-report\.json$/);
});
