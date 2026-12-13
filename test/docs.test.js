import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ENGINE_VERSION as LIB_ENGINE_VERSION } from '../lib/rules.js';
import { ENGINE_VERSION as DOCS_ENGINE_VERSION, evaluateShipment } from '../docs/rules.js';
import { parseReadingsCsv } from '../docs/csv.js';
import { profiles, shipmentsById } from '../docs/fixtures.js';

async function text(relativePath) {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

test('the static docs build ships byte-identical copies of the shared modules', async () => {
  const pairs = [
    ['../lib/rules.js', '../docs/rules.js'],
    ['../lib/csv.js', '../docs/csv.js'],
    ['../lib/explanation.js', '../docs/explanation.js'],
    ['../public/batch.js', '../docs/batch.js'],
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

  const app = await text('../docs/app.js');
  assert.match(app, /from '\.\/rules\.js'/);
  assert.match(app, /from '\.\/csv\.js'/);
  assert.match(app, /from '\.\/batch\.js'/);
  assert.doesNotMatch(app, /fetch\(/);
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
