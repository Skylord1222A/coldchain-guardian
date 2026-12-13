import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ENGINE_VERSION as LIB_ENGINE_VERSION } from '../lib/rules.js';
import { ENGINE_VERSION as DOCS_ENGINE_VERSION, evaluateShipment } from '../docs/rules.js';
import { parseReadingsCsv } from '../docs/csv.js';
import { profiles, shipmentsById } from '../docs/fixtures.js';
import { buildEditedProfile } from '../docs/profile-editor.js';
import { buildEvidencePack, buildPrintableReportHtml } from '../docs/report.js';

async function text(relativePath) {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

test('the static docs build ships byte-identical copies of the shared modules', async () => {
  const pairs = [
    ['../lib/rules.js', '../docs/rules.js'],
    ['../lib/csv.js', '../docs/csv.js'],
    ['../lib/explanation.js', '../docs/explanation.js'],
    ['../public/batch.js', '../docs/batch.js'],
    ['../public/report.js', '../docs/report.js'],
    ['../public/profile-editor.js', '../docs/profile-editor.js'],
    ['../data/fixtures.js', '../docs/fixtures.js'],
    ['../public/styles.css', '../docs/styles.css'],
    ['../public/favicon.svg', '../docs/favicon.svg'],
  ];

  for (const [source, copy] of pairs) {
    assert.equal(await text(copy), await text(source), `${copy} must match ${source}. Run npm run build:docs.`);
  }

  assert.equal(DOCS_ENGINE_VERSION, LIB_ENGINE_VERSION);
  assert.equal(await text('../docs/.nojekyll'), '');
});

test('the static demo is clearly labelled and points at the browser modules', async () => {
  const html = await text('../docs/index.html');
  assert.match(html, /STATIC GITHUB PAGES BUILD/);
  assert.match(html, /same deterministic rules module/i);
  assert.match(html, /STATIC DEMO · NO SERVER/);
  assert.match(html, /skylord1222a\.github\.io\/coldchain-guardian/);
  assert.match(html, /live demo/i);
  assert.match(html, /served by GitHub Pages/i);
  assert.match(html, /<script type="module" src="\.\/app\.js"><\/script>/);
  assert.match(html, /\.\/samples\/clean-vaccine\.csv/);
  assert.match(html, /simulated demo data/i);
  assert.match(html, /id="profile-editor"/);
  assert.match(html, /id="profile-min"/);
  assert.match(html, /Wellknown discovery and the MCP tool API are server-demo features/i);
  assert.match(html, /no network calls/i);

  const app = await text('../docs/app.js');
  assert.match(app, /from '\.\/rules\.js'/);
  assert.match(app, /from '\.\/csv\.js'/);
  assert.match(app, /from '\.\/batch\.js'/);
  assert.match(app, /from '\.\/report\.js'/);
  assert.match(app, /from '\.\/profile-editor\.js'/);
  assert.match(app, /buildPrintableReportHtml/);
  assert.match(app, /buildEditedProfile/);
  assert.doesNotMatch(app, /fetch\(/);
});

test('profile editing and report exports work with the docs modules', () => {
  const shipment = shipmentsById['excursion-insulin'];
  const base = profiles['insulin-2-8'];
  const edited = buildEditedProfile(base, {
    allowedMinC: '2',
    allowedMaxC: '8',
    maxExcursionMinutes: '300',
    discardExcursionMinutes: '400',
    discardPeakC: '25',
  });
  assert.equal(evaluateShipment(shipment, base).verdict, 'QUARANTINE');
  assert.equal(evaluateShipment(shipment, edited).verdict, 'KEEP');

  const invalid = buildEditedProfile(base, { allowedMinC: '9', allowedMaxC: '8' });
  assert.equal(evaluateShipment(shipment, invalid).verdict, 'NEEDS REVIEW');

  const report = evaluateShipment(shipment, base);
  const pack = buildEvidencePack(report, { generatedAt: '2026-12-13T00:00:00.000Z' });
  assert.equal(pack.schema, 'coldchain-guardian/evidence-pack/v1');
  assert.equal(pack.verdict, 'QUARANTINE');
  const html = buildPrintableReportHtml(report, { generatedAt: '2026-12-13T00:00:00.000Z' });
  assert.match(html, /QUARANTINE/);
  assert.match(html, /SIMULATED DEMO DATA/);
  assert.doesNotMatch(html, /<script/i);
});

test('the docs sample CSVs are identical and evaluate with the docs rules copy', async () => {
  for (const id of ['clean-vaccine', 'excursion-insulin', 'gap-chilled-food']) {
    assert.equal(
      await text(`../docs/samples/${id}.csv`),
      await text(`../public/samples/${id}.csv`),
      `${id}: docs sample must match public sample`,
    );
  }

  const csvText = await text('../docs/samples/clean-vaccine.csv');
  const { readings } = parseReadingsCsv(csvText);
  const original = shipmentsById['clean-vaccine'];
  const uploaded = {
    ...original,
    id: 'docs-upload',
    dataMode: 'upload',
    expectedStart: readings[0].t,
    expectedEnd: readings[readings.length - 1].t,
    readings,
  };
  const report = evaluateShipment(uploaded, profiles['vaccine-2-8']);
  assert.equal(report.verdict, 'KEEP');
  assert.equal(report.confidence, 100);
  assert.equal(report.dataLabel, 'UPLOADED LOGGER DATA');

  const discard = evaluateShipment(
    shipmentsById['discard-chilled-food'],
    profiles['chilled-food-0-4'],
  );
  assert.equal(discard.verdict, 'DISCARD');
});
