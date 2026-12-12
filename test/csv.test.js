import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CsvError, parseReadingsCsv, readingsToCsv } from '../lib/csv.js';
import { evaluateShipment } from '../lib/rules.js';
import { profiles, shipmentsById } from '../data/fixtures.js';

function expectCsvError(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof CsvError, `expected CsvError, got ${error?.name}`);
    assert.equal(error.code, code, `expected ${code}, got ${error.code}`);
    return true;
  });
}

test('CSV parsing accepts aliases, quotes, BOM, CRLF, extra columns, and sorts rows', () => {
  const csv =
    '\uFEFFTime,Source,Temperature\r\n' +
    '2026-12-08T01:00:00Z,logger-A,"4.5"\r\n' +
    '\r\n' +
    '2026-12-08T00:00:00Z,logger-A,3.0\r\n';

  const { readings, rowCount } = parseReadingsCsv(csv);
  assert.equal(rowCount, 2);
  assert.deepEqual(readings, [
    { t: '2026-12-08T00:00:00.000Z', tempC: 3 },
    { t: '2026-12-08T01:00:00.000Z', tempC: 4.5 },
  ]);
});

test('CSV parsing fails closed on empty, malformed, or incomplete input', () => {
  const cases = [
    ['empty', '', 'CSV_EMPTY'],
    ['whitespace only', '   \n \r\n', 'CSV_EMPTY'],
    ['missing required header', 'foo,bar\n2026-12-08T00:00:00Z,4', 'CSV_HEADER'],
    ['header only', 'timestamp,tempC\n', 'CSV_NO_ROWS'],
    ['short row', 'timestamp,tempC\n2026-12-08T00:00:00Z', 'CSV_COLUMNS'],
    ['naive timestamp', 'timestamp,tempC\n2026-12-08T00:00:00,4', 'CSV_TIMESTAMP'],
    ['invalid date', 'timestamp,tempC\n2026-02-30T00:00:00Z,4', 'CSV_TIMESTAMP'],
    ['empty timestamp', 'timestamp,tempC\n,4', 'CSV_TIMESTAMP'],
    ['non-numeric temperature', 'timestamp,tempC\n2026-12-08T00:00:00Z,hot', 'CSV_TEMP'],
    ['hex temperature', 'timestamp,tempC\n2026-12-08T00:00:00Z,0x10', 'CSV_TEMP'],
    ['empty temperature', 'timestamp,tempC\n2026-12-08T00:00:00Z,', 'CSV_TEMP'],
    ['unclosed quote', 'timestamp,tempC\n"2026-12-08T00:00:00Z,4.1', 'CSV_QUOTE'],
    [
      'quote inside an unquoted field',
      'timestamp,tempC\n2026-12-08T00:00:00Z,4"1',
      'CSV_QUOTE',
    ],
  ];

  for (const [name, csv, code] of cases) {
    assert.throws(
      () => parseReadingsCsv(csv),
      (error) => {
        assert.ok(error instanceof CsvError, `${name}: expected CsvError`);
        assert.equal(error.code, code, `${name}: code`);
        assert.ok(error.message.length > 0, `${name}: message`);
        return true;
      },
      name,
    );
  }

  const bad = 'timestamp,tempC\n2026-12-08T00:00:00,4';
  assert.throws(
    () => parseReadingsCsv(bad),
    (error) => {
      assert.equal(error.row, 2);
      assert.match(error.message, /Row 2/);
      assert.match(error.message, /ISO 8601/);
      return true;
    },
  );
});

test('CSV parsing enforces the row limit', () => {
  const csv = ['timestamp,tempC'];
  for (let index = 0; index < 3; index += 1) {
    csv.push(`2026-12-08T0${index}:00:00Z,4`);
  }
  expectCsvError(() => parseReadingsCsv(csv.join('\n'), { maxRows: 2 }), 'CSV_TOO_MANY_ROWS');
});

test('CSV export round-trips through the parser', () => {
  const original = shipmentsById['excursion-insulin'].readings.slice(0, 5);
  const csv = readingsToCsv(original);
  assert.ok(csv.startsWith('timestamp,tempC\n'));
  const { readings } = parseReadingsCsv(csv);
  assert.deepEqual(
    readings,
    original.map((reading) => ({
      t: new Date(Date.parse(reading.t)).toISOString(),
      tempC: reading.tempC,
    })),
  );
  assert.throws(() => readingsToCsv([{ t: 'not-a-date', tempC: 4 }]), /invalid timestamp/);
  assert.throws(() => readingsToCsv([{ t: '2026-12-08T00:00:00Z', tempC: 'cold' }]), /invalid temperature/);
});

test('the downloadable sample CSVs reproduce the demo verdicts', async () => {
  const cases = [
    ['clean-vaccine', 'vaccine-2-8', 'KEEP', 100],
    ['excursion-insulin', 'insulin-2-8', 'QUARANTINE', 100],
    ['gap-chilled-food', 'chilled-food-0-4', 'NEEDS REVIEW', 65],
  ];

  for (const [id, profileId, verdict, confidence] of cases) {
    const file = new URL(`../public/samples/${id}.csv`, import.meta.url);
    const csvText = await readFile(file, 'utf8');
    const { readings } = parseReadingsCsv(csvText);
    const original = shipmentsById[id];
    assert.equal(readings.length, original.readings.length, `${id}: reading count`);

    const shipment = {
      ...original,
      id: `sample-${id}`,
      dataMode: 'upload',
      expectedStart: readings[0].t,
      expectedEnd: readings[readings.length - 1].t,
      readings,
    };
    const report = evaluateShipment(shipment, profiles[profileId]);
    assert.equal(report.verdict, verdict, `${id}: verdict`);
    assert.equal(report.confidence, confidence, `${id}: confidence`);
    assert.equal(report.dataLabel, 'UPLOADED LOGGER DATA');
  }
});
