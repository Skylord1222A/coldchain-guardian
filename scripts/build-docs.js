import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readingsToCsv } from '../lib/csv.js';
import { shipmentsById } from '../data/fixtures.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_DIR = join(ROOT, 'docs');
const PUBLIC_SAMPLES_DIR = join(ROOT, 'public', 'samples');
const DOCS_SAMPLES_DIR = join(DOCS_DIR, 'samples');

const COPIES = [
  ['lib/rules.js', 'rules.js'],
  ['lib/csv.js', 'csv.js'],
  ['lib/explanation.js', 'explanation.js'],
  ['data/fixtures.js', 'fixtures.js'],
  ['public/batch.js', 'batch.js'],
  ['public/report.js', 'report.js'],
  ['public/profile-editor.js', 'profile-editor.js'],
  ['public/styles.css', 'styles.css'],
  ['public/favicon.svg', 'favicon.svg'],
];

const SAMPLE_IDS = ['clean-vaccine', 'excursion-insulin', 'gap-chilled-food'];

async function copyIntoDocs(source, targetName) {
  const target = join(DOCS_DIR, targetName);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(ROOT, source), target);
}

async function writeSamples(directory) {
  await mkdir(directory, { recursive: true });
  for (const id of SAMPLE_IDS) {
    const shipment = shipmentsById[id];
    if (!shipment) {
      throw new Error(`Missing sample shipment fixture: ${id}`);
    }
    await writeFile(join(directory, `${id}.csv`), `${readingsToCsv(shipment.readings)}\n`, 'utf8');
  }
}

for (const [source, targetName] of COPIES) {
  await copyIntoDocs(source, targetName);
  console.log(`[docs] ${source} -> docs/${targetName}`);
}

await writeSamples(PUBLIC_SAMPLES_DIR);
await writeSamples(DOCS_SAMPLES_DIR);
await writeFile(join(DOCS_DIR, '.nojekyll'), '', 'utf8');

console.log(`[docs] samples: ${SAMPLE_IDS.join(', ')}`);
console.log('[docs] static GitHub Pages build refreshed');
