import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CsvError, readingsToCsv } from '../lib/csv.js';
import {
  TOOL_DEFINITION,
  TOOL_NAME,
  ToolInputError,
  evaluateToolInput,
} from '../lib/tool.js';
import { shipmentsById } from '../data/fixtures.js';

const TOOL_FILE = fileURLToPath(
  new URL('../mcp/evaluate_shipment.tool.json', import.meta.url),
);
const CLI_FILE = fileURLToPath(
  new URL('../scripts/evaluate-shipment.js', import.meta.url),
);

test('the MCP-style tool definition matches the served definition', () => {
  const fileDefinition = JSON.parse(readFileSync(TOOL_FILE, 'utf8'));
  assert.deepEqual(fileDefinition, TOOL_DEFINITION);
  assert.equal(TOOL_DEFINITION.name, TOOL_NAME);
  assert.equal(TOOL_DEFINITION.name, 'evaluate_shipment');
  assert.equal(TOOL_DEFINITION.annotations.readOnlyHint, true);
  assert.ok(TOOL_DEFINITION.inputSchema.properties.profileId.enum.includes('insulin-2-8'));
  assert.deepEqual(TOOL_DEFINITION.inputSchema.anyOf, [
    { required: ['readings'] },
    { required: ['csvText'] },
  ]);
});

test('the tool evaluates readings with a built-in profile and returns verdict plus evidence', () => {
  const shipment = shipmentsById['excursion-insulin'];
  const result = evaluateToolInput({
    profileId: 'insulin-2-8',
    readings: shipment.readings,
  });

  assert.equal(result.tool, 'evaluate_shipment');
  assert.equal(result.dataLabel, 'UPLOADED LOGGER DATA');
  assert.equal(result.verdict, 'QUARANTINE');
  assert.equal(result.confidence, 100);
  assert.equal(result.profile.id, 'insulin-2-8');
  assert.ok(result.evidence.length > 0);
  assert.equal(result.excursion.totalMinutes, 180);
  assert.ok(result.recommendedNextStep.includes('Hold the shipment'));
  assert.ok(result.readings.length > 0);
});

test('the tool accepts CSV text and uses the same rules', () => {
  const csvText = readingsToCsv(shipmentsById['clean-vaccine'].readings);
  const result = evaluateToolInput({ profileId: 'vaccine-2-8', csvText });

  assert.equal(result.verdict, 'KEEP');
  assert.equal(result.confidence, 100);
  assert.equal(result.dataQuality.readingCount, 49);
  assert.equal(result.shipment.expectedStart, '2026-12-08T00:00:00.000Z');
});

test('an invalid profile override fails closed to NEEDS REVIEW instead of throwing', () => {
  const shipment = shipmentsById['clean-vaccine'];
  const result = evaluateToolInput({
    profileId: 'vaccine-2-8',
    profile: { allowedMinC: 9, allowedMaxC: 8 },
    readings: shipment.readings,
  });

  assert.equal(result.verdict, 'NEEDS REVIEW');
  assert.equal(result.confidence, 0);
  assert.ok(result.dataQuality.issues.some((issue) => issue.code === 'invalid_profile'));
  assert.equal(result.dataLabel, 'UPLOADED LOGGER DATA');
});

test('the tool rejects malformed or ambiguous input without a verdict', () => {
  assert.throws(
    () => evaluateToolInput({ profileId: 'vaccine-2-8', readings: [], csvText: 'a,b' }),
    ToolInputError,
  );
  assert.throws(() => evaluateToolInput({ profileId: 'vaccine-2-8' }), ToolInputError);
  assert.throws(
    () =>
      evaluateToolInput({
        profileId: 'vaccine-2-8',
        csvText: 'timestamp,tempC\n2026-12-08T00:00:00,4.1',
      }),
    CsvError,
  );
});

test('the CLI prints the tool JSON and exits 0, and exits 2 on bad input', () => {
  const shipment = shipmentsById['clean-vaccine'];
  const ok = spawnSync(process.execPath, [CLI_FILE], {
    input: JSON.stringify({ profileId: 'vaccine-2-8', readings: shipment.readings }),
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(ok.status, 0, ok.stderr);
  const result = JSON.parse(ok.stdout);
  assert.equal(result.tool, 'evaluate_shipment');
  assert.equal(result.verdict, 'KEEP');

  const bad = spawnSync(process.execPath, [CLI_FILE], {
    input: '{"profileId":"vaccine-2-8"}',
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(bad.status, 2);
  const error = JSON.parse(bad.stderr);
  assert.equal(error.error.code, 'TOOL_INPUT');
  assert.equal(JSON.stringify(error).includes('verdict'), false);
});
