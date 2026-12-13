#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { CsvError } from '../lib/csv.js';
import { evaluateToolInput, ToolInputError } from '../lib/tool.js';

function readInput(argv) {
  const flagIndex = argv.indexOf('--input');
  if (flagIndex !== -1) {
    const path = argv[flagIndex + 1];
    if (!path) throw new ToolInputError('--input requires a JSON file path.');
    return readFileSync(path, 'utf8');
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(
      'Usage: npm run tool:evaluate -- --input payload.json\n' +
        '   or: cat payload.json | npm run tool:evaluate\n' +
        'Reads one JSON object and prints the deterministic evaluate_shipment result.\n',
    );
    process.exit(0);
  }
  return readFileSync(0, 'utf8');
}

function fail(error) {
  const payload =
    error instanceof CsvError
      ? { error: { code: 'BAD_CSV', csvCode: error.code, row: error.row, message: error.message } }
      : error instanceof ToolInputError
        ? { error: { code: error.code, message: error.message } }
        : { error: { code: 'BAD_INPUT', message: 'Input must be a valid JSON object.' } };
  process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exit(2);
}

try {
  const raw = readInput(process.argv.slice(2));
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    throw new ToolInputError('Input must be valid JSON.');
  }
  const result = evaluateToolInput(input);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  fail(error);
}
