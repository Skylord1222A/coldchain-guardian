import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WELLKNOWN_API_BASE,
  WELLKNOWN_DOCS_URL,
  searchRelatedTools,
} from '../lib/wellknown.js';

test('Wellknown search is anonymous, read-only, and normalizes results', async () => {
  let captured = null;
  const payload = {
    total: 1,
    results: [
      {
        id: 'record-1',
        handle: 'sensor-co',
        name: 'Sensor Co MCP',
        kind: 'mcp-server',
        summary: 'Temperature sensor monitoring tools.',
        status: 'healthy',
        statusReason: null,
        protocols: ['mcp'],
        primaryEndpointUrl: 'https://sensors.example.com/mcp',
        lastObservedOkAt: '2026-12-01T12:00:00.000Z',
        claimVerified: true,
      },
    ],
  };

  const result = await searchRelatedTools({
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  assert.ok(captured);
  assert.equal(captured.init.method, 'GET');
  assert.equal(captured.init.headers.accept, 'application/json');
  assert.equal(captured.init.headers.authorization, undefined);
  assert.equal(captured.init.headers['x-goog-api-key'], undefined);
  assert.ok(captured.url.startsWith(`${WELLKNOWN_API_BASE}/search?`));
  assert.ok(captured.url.includes('q=temperature+sensor+monitoring'));
  assert.ok(captured.url.includes('protocol=mcp'));
  assert.ok(captured.url.includes('remote=true'));
  assert.ok(captured.url.includes('limit=5'));

  assert.equal(result.ok, true);
  assert.equal(result.source, 'wellknown.network');
  assert.equal(result.docs, WELLKNOWN_DOCS_URL);
  assert.equal(result.total, 1);
  assert.equal(result.query, 'temperature sensor monitoring');
  assert.deepEqual(result.results, [
    {
      id: 'record-1',
      handle: 'sensor-co',
      name: 'Sensor Co MCP',
      kind: 'mcp-server',
      summary: 'Temperature sensor monitoring tools.',
      status: 'healthy',
      statusReason: null,
      protocols: ['mcp'],
      primaryEndpointUrl: 'https://sensors.example.com/mcp',
      lastObservedOkAt: '2026-12-01T12:00:00.000Z',
      claimVerified: true,
      recordUrl: 'https://wellknown.network/agents/sensor-co',
    },
  ]);
});

test('Wellknown HTTP failure degrades gracefully without throwing', async () => {
  const result = await searchRelatedTools({
    fetchImpl: async () => new Response('unavailable', { status: 503 }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.source, 'wellknown.network');
  assert.equal(result.docs, WELLKNOWN_DOCS_URL);
  assert.deepEqual(result.results, []);
  assert.match(result.error, /unavailable/i);
});

test('Wellknown network errors and unexpected shapes degrade gracefully', async () => {
  const networkFailure = await searchRelatedTools({
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(networkFailure.ok, false);
  assert.deepEqual(networkFailure.results, []);

  const badShape = await searchRelatedTools({
    fetchImpl: async () =>
      new Response(JSON.stringify({ results: 'not-an-array' }), { status: 200 }),
  });
  assert.equal(badShape.ok, false);
  assert.match(badShape.error, /unavailable/i);
});

test('Wellknown limits and caps the number of returned records', async () => {
  const many = Array.from({ length: 12 }, (_, index) => ({
    id: `record-${index}`,
    name: `Record ${index}`,
    handle: `record-${index}`,
    protocols: [],
  }));

  const result = await searchRelatedTools({
    limit: 99,
    fetchImpl: async (url) => {
      assert.ok(url.includes('limit=10'));
      return new Response(JSON.stringify({ total: many.length, results: many }), {
        status: 200,
      });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.results.length, 10);
});