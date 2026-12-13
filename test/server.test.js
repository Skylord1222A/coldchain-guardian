import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server.js';
import { readingsToCsv } from '../lib/csv.js';
import { shipmentsById } from '../data/fixtures.js';

async function withServer(options, run) {
  const server = createAppServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    return await run(base);
  } finally {
    await new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    });
  }
}

async function postEvaluation(base, body) {
  return fetch(`${base}/api/evaluate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function postCsv(base, body) {
  return fetch(`${base}/api/evaluate-csv`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('health, shipment index, and static assets expose no secrets and set security headers', async () => {
  await withServer({ geminiApiKey: '', geminiModel: 'gemini-test' }, async (base) => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.match(health.headers.get('content-security-policy'), /default-src 'self'/);
    const healthBody = await health.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.engine, 'deterministic');
    assert.equal(healthBody.aiConfigured, false);
    assert.equal(healthBody.demoDataOnly, true);
    assert.equal(healthBody.wellknown.enabled, true);

    const shipments = await fetch(`${base}/api/shipments`);
    assert.equal(shipments.status, 200);
    assert.equal(shipments.headers.get('cache-control'), 'no-store');
    const shipmentBody = await shipments.json();
    assert.equal(shipmentBody.dataMode, 'mock');
    assert.equal(shipmentBody.dataLabel, 'SIMULATED DEMO DATA');
    assert.deepEqual(
      shipmentBody.shipments.map((shipment) => shipment.id),
      ['clean-vaccine', 'excursion-insulin', 'gap-chilled-food', 'discard-chilled-food'],
    );
    assert.deepEqual(
      shipmentBody.shipments.map((shipment) => shipment.demoGoal),
      ['KEEP', 'QUARANTINE', 'NEEDS REVIEW', 'DISCARD'],
    );

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /ColdChain Guardian/);
    assert.match(html, /SIMULATED DEMO DATA/);
    assert.match(html, /never returns KEEP when the logger data is missing/i);

    const css = await fetch(`${base}/styles.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);

    const app = await fetch(`${base}/app.js`);
    assert.equal(app.status, 200);
    assert.match(app.headers.get('content-type'), /javascript/);

    const head = await fetch(`${base}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    const missing = await fetch(`${base}/does-not-exist`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'NOT_FOUND');

    const traversal = await fetch(`${base}/%2e%2e%2fserver.js`);
    assert.equal(traversal.status, 404);
  });
});

test('all four built-in shipments return their expected verdicts with template explanations', async () => {
  const expectations = [
    ['clean-vaccine', 'KEEP', 100],
    ['excursion-insulin', 'QUARANTINE', 100],
    ['gap-chilled-food', 'NEEDS REVIEW', 65],
    ['discard-chilled-food', 'DISCARD', 100],
  ];

  await withServer({ geminiApiKey: '' }, async (base) => {
    for (const [shipmentId, verdict, confidence] of expectations) {
      const response = await postEvaluation(base, { shipmentId });
      assert.equal(response.status, 200);
      const body = await response.json();

      assert.equal(body.verdict, verdict, `${shipmentId}: verdict`);
      assert.equal(body.confidence, confidence, `${shipmentId}: confidence`);
      assert.equal(body.dataMode, 'mock');
      assert.equal(body.dataLabel, 'SIMULATED DEMO DATA');
      assert.equal(body.shipment.id, shipmentId);
      assert.ok(body.evidence.length > 0);
      assert.ok(body.readings.length > 0);
      assert.equal(body.explanation.source, 'template');
      assert.match(body.explanation.label, /no Gemini key/i);
      assert.equal(body.explanation.model, null);
      assert.ok(body.explanation.text.includes(verdict));
      assert.match(body.explanation.text, /simulated demo data/i);
    }
  });
});

test('a configured Gemini key stays server-side, is sent by header, and never leaks into responses', async () => {
  const secret = 'unit-test-server-gemini-secret';
  let captured = null;

  await withServer(
    {
      geminiApiKey: secret,
      geminiModel: 'gemini-test',
      explanationFetchImpl: async (url, init) => {
        captured = { url, init };
        return new Response('denied', { status: 401 });
      },
    },
    async (base) => {
      const health = await fetch(`${base}/api/health`);
      const healthBody = await health.json();
      assert.equal(healthBody.aiConfigured, true);
      assert.equal(JSON.stringify(healthBody).includes(secret), false);

      const response = await postEvaluation(base, { shipmentId: 'clean-vaccine' });
      const body = await response.json();

      assert.ok(captured);
      assert.equal(captured.url.includes(secret), false);
      assert.equal(captured.init.headers['x-goog-api-key'], secret);
      assert.match(captured.url, /\/models\/gemini-test:generateContent$/);
      assert.equal(JSON.stringify(body).includes(secret), false);
      assert.equal(body.explanation.source, 'template');
      assert.equal(body.explanation.reason, 'HTTP 401');
      assert.equal(body.verdict, 'KEEP');
    },
  );
});

test('API validation is strict and returns structured errors', async () => {
  await withServer({ geminiApiKey: '' }, async (base) => {
    const noId = await postEvaluation(base, {});
    assert.equal(noId.status, 400);
    assert.equal((await noId.json()).error.code, 'BAD_REQUEST');

    const unknown = await postEvaluation(base, { shipmentId: 'not-a-shipment' });
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).error.code, 'SHIPMENT_NOT_FOUND');

    const getEvaluate = await fetch(`${base}/api/evaluate`);
    assert.equal(getEvaluate.status, 405);
    assert.equal(getEvaluate.headers.get('allow'), 'POST');

    const badJson = await fetch(`${base}/api/evaluate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(badJson.status, 400);

    const oversized = await postEvaluation(base, {
      shipmentId: 'clean-vaccine',
      padding: 'x'.repeat(20_000),
    });
    assert.equal(oversized.status, 413);

    const unknownApi = await fetch(`${base}/api/not-real`);
    assert.equal(unknownApi.status, 404);
    assert.equal((await unknownApi.json()).error.code, 'NOT_FOUND');

    const postStatic = await fetch(`${base}/`, { method: 'POST' });
    assert.equal(postStatic.status, 405);
    assert.equal(postStatic.headers.get('allow'), 'GET, HEAD');
  });
});

test('the Wellknown route is optional, cached, and failure-tolerant', async () => {
  let calls = 0;
  const payload = {
    total: 1,
    results: [
      {
        id: 'record-1',
        handle: 'sensor-co',
        name: 'Sensor Co MCP',
        kind: 'mcp-server',
        summary: 'Temperature sensor monitoring.',
        status: 'healthy',
        protocols: ['mcp'],
        primaryEndpointUrl: 'https://sensors.example.com/mcp',
        claimVerified: true,
      },
    ],
  };

  await withServer(
    {
      geminiApiKey: '',
      wellknownFetchImpl: async () => {
        calls += 1;
        return new Response(JSON.stringify(payload), { status: 200 });
      },
    },
    async (base) => {
      const first = await fetch(`${base}/api/wellknown/related`);
      assert.equal(first.status, 200);
      const body = await first.json();
      assert.equal(body.ok, true);
      assert.equal(body.source, 'wellknown.network');
      assert.equal(body.results.length, 1);
      assert.match(body.note, /never affect a ColdChain Guardian verdict/i);
      assert.equal(body.results[0].recordUrl, 'https://wellknown.network/agents/sensor-co');

      const second = await fetch(`${base}/api/wellknown/related`);
      const secondBody = await second.json();
      assert.equal(secondBody.ok, true);
      assert.equal(calls, 1);

      const method = await fetch(`${base}/api/wellknown/related`, { method: 'POST' });
      assert.equal(method.status, 405);
      assert.equal(method.headers.get('allow'), 'GET');
    },
  );
});

test('a Wellknown outage returns 200 with ok false and does not break the demo', async () => {
  await withServer(
    {
      geminiApiKey: '',
      wellknownFetchImpl: async () => {
        throw new Error('network down');
      },
    },
    async (base) => {
      const response = await fetch(`${base}/api/wellknown/related`);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.ok, false);
      assert.equal(body.results.length, 0);
      assert.match(body.error, /unavailable/i);
      assert.match(body.note, /never affect/i);

      const evaluation = await postEvaluation(base, { shipmentId: 'clean-vaccine' });
      assert.equal(evaluation.status, 200);
      assert.equal((await evaluation.json()).verdict, 'KEEP');
    },
  );
});

test('a failed Wellknown lookup is not cached, so a retry can recover', async () => {
  let calls = 0;
  const payload = {
    total: 1,
    results: [{ id: 'record-1', handle: 'sensor-co', name: 'Sensor Co', protocols: [] }],
  };

  await withServer(
    {
      geminiApiKey: '',
      wellknownFetchImpl: async () => {
        calls += 1;
        if (calls === 1) throw new Error('transient outage');
        return new Response(JSON.stringify(payload), { status: 200 });
      },
    },
    async (base) => {
      const first = await (await fetch(`${base}/api/wellknown/related`)).json();
      assert.equal(first.ok, false);

      const second = await (await fetch(`${base}/api/wellknown/related`)).json();
      assert.equal(second.ok, true);
      assert.equal(second.results.length, 1);
      assert.equal(calls, 2);

      const third = await (await fetch(`${base}/api/wellknown/related`)).json();
      assert.equal(third.ok, true);
      assert.equal(calls, 2);
    },
  );
});
test('product profiles and downloadable sample CSVs are exposed', async () => {
  await withServer({ geminiApiKey: '' }, async (base) => {
    const profilesResponse = await fetch(`${base}/api/profiles`);
    assert.equal(profilesResponse.status, 200);
    const profilesBody = await profilesResponse.json();
    assert.deepEqual(
      profilesBody.profiles.map((profile) => profile.id),
      ['vaccine-2-8', 'insulin-2-8', 'chilled-food-0-4'],
    );
    const vaccine = profilesBody.profiles.find((profile) => profile.id === 'vaccine-2-8');
    assert.equal(vaccine.allowedMinC, 2);
    assert.equal(vaccine.allowedMaxC, 8);

    const sample = await fetch(`${base}/samples/clean-vaccine.csv`);
    assert.equal(sample.status, 200);
    assert.match(sample.headers.get('content-type'), /text\/csv/);
    assert.match(sample.headers.get('content-disposition'), /attachment; filename="clean-vaccine.csv"/);
    const csvText = await sample.text();
    assert.ok(csvText.startsWith('timestamp,tempC'));
    assert.equal(csvText.trim().split('\n').length, 50);

    const method = await fetch(`${base}/api/profiles`, { method: 'POST' });
    assert.equal(method.status, 405);
    assert.equal(method.headers.get('allow'), 'GET');
  });
});

test('CSV uploads are evaluated with the same rules and labelled as uploaded data', async () => {
  await withServer({ geminiApiKey: '' }, async (base) => {
    const expectations = [
      ['clean-vaccine.csv', 'vaccine-2-8', 'KEEP', 100],
      ['excursion-insulin.csv', 'insulin-2-8', 'QUARANTINE', 100],
      ['gap-chilled-food.csv', 'chilled-food-0-4', 'NEEDS REVIEW', 65],
    ];

    for (const [file, profileId, verdict, confidence] of expectations) {
      const csvText = await (await fetch(`${base}/samples/${file}`)).text();
      const response = await postCsv(base, { profileId, csvText });
      assert.equal(response.status, 200, `${file}: status`);
      const body = await response.json();

      assert.equal(body.verdict, verdict, `${file}: verdict`);
      assert.equal(body.confidence, confidence, `${file}: confidence`);
      assert.equal(body.dataMode, 'upload', `${file}: data mode`);
      assert.equal(body.dataLabel, 'UPLOADED LOGGER DATA', `${file}: data label`);
      assert.ok(body.shipment.id.startsWith('upload-'), `${file}: upload id`);
      assert.ok(body.explanation.text.includes('uploaded logger data'), `${file}: explanation`);
      assert.equal(body.explanation.source, 'template');
      assert.doesNotMatch(body.explanation.text, /simulated demo data/i);
    }

    const excursionText = await (await fetch(`${base}/samples/excursion-insulin.csv`)).text();
    const excursion = await (await postCsv(base, {
      profileId: 'insulin-2-8',
      csvText: excursionText,
    })).json();
    assert.equal(excursion.excursion.totalMinutes, 180);
    assert.equal(excursion.excursion.peakC, 14);

    const gap = await (await postCsv(base, {
      profileId: 'chilled-food-0-4',
      csvText: await (await fetch(`${base}/samples/gap-chilled-food.csv`)).text(),
    })).json();
    assert.equal(gap.dataQuality.gapMinutes, 300);
    assert.notEqual(gap.verdict, 'KEEP');
  });
});

test('malformed CSV input fails closed with a clear error and never a verdict', async () => {
  await withServer({ geminiApiKey: '' }, async (base) => {
    const cases = [
      ['empty csv', { profileId: 'vaccine-2-8', csvText: '' }, 'BAD_CSV'],
      ['missing header', { profileId: 'vaccine-2-8', csvText: 'a,b\n1,2' }, 'BAD_CSV'],
      [
        'naive timestamp',
        { profileId: 'vaccine-2-8', csvText: 'timestamp,tempC\n2026-12-08T00:00:00,4.1' },
        'BAD_CSV',
      ],
      [
        'non-numeric temperature',
        { profileId: 'vaccine-2-8', csvText: 'timestamp,tempC\n2026-12-08T00:00:00Z,hot' },
        'BAD_CSV',
      ],
      [
        'short row',
        { profileId: 'vaccine-2-8', csvText: 'timestamp,tempC\n2026-12-08T00:00:00Z' },
        'BAD_CSV',
      ],
      ['unknown profile', { profileId: 'not-a-profile', csvText: 'timestamp,tempC\n2026-12-08T00:00:00Z,4' }, 'UNKNOWN_PROFILE'],
    ];

    for (const [name, payload, expectedCode] of cases) {
      const response = await postCsv(base, payload);
      assert.equal(response.status, 400, `${name}: status`);
      const body = await response.json();
      assert.equal(body.error.code, expectedCode, `${name}: code`);
      assert.equal('verdict' in body, false, `${name}: must not return a verdict`);
    }

    const badTimestamp = await postCsv(base, {
      profileId: 'vaccine-2-8',
      csvText: 'timestamp,tempC\n2026-12-08T00:00:00,4.1',
    });
    const badBody = await badTimestamp.json();
    assert.equal(badBody.error.csvCode, 'CSV_TIMESTAMP');
    assert.equal(badBody.error.row, 2);
    assert.match(badBody.error.message, /ISO 8601/);

    const oversized = await postCsv(base, {
      profileId: 'vaccine-2-8',
      csvText: `timestamp,tempC\n${'x'.repeat(250000)}`,
    });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, 'CSV_TOO_LARGE');

    const getRoute = await fetch(`${base}/api/evaluate-csv`);
    assert.equal(getRoute.status, 405);
    assert.equal(getRoute.headers.get('allow'), 'POST');
  });
});

async function postTool(base, body) {
  return fetch(`${base}/api/tool/evaluate_shipment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('the evaluate_shipment tool is discoverable and evaluates readings or CSV', async () => {
  await withServer({ geminiApiKey: '' }, async (base) => {
    const definition = await fetch(`${base}/api/tool/evaluate_shipment`);
    assert.equal(definition.status, 200);
    const definitionBody = await definition.json();
    assert.equal(definitionBody.tool.name, 'evaluate_shipment');
    assert.equal(definitionBody.tool.annotations.readOnlyHint, true);

    const readingsResponse = await postTool(base, {
      profileId: 'vaccine-2-8',
      readings: shipmentsById['clean-vaccine'].readings,
    });
    assert.equal(readingsResponse.status, 200);
    const readingsBody = await readingsResponse.json();
    assert.equal(readingsBody.tool, 'evaluate_shipment');
    assert.equal(readingsBody.verdict, 'KEEP');
    assert.equal(readingsBody.confidence, 100);
    assert.equal(readingsBody.dataLabel, 'UPLOADED LOGGER DATA');
    assert.ok(readingsBody.evidence.length > 0);
    assert.equal('explanation' in readingsBody, false);

    const csvResponse = await postTool(base, {
      profileId: 'insulin-2-8',
      csvText: readingsToCsv(shipmentsById['excursion-insulin'].readings),
    });
    assert.equal(csvResponse.status, 200);
    const csvBody = await csvResponse.json();
    assert.equal(csvBody.verdict, 'QUARANTINE');
    assert.equal(csvBody.excursion.totalMinutes, 180);

    const invalidProfile = await postTool(base, {
      profileId: 'vaccine-2-8',
      profile: { allowedMinC: 9 },
      readings: shipmentsById['clean-vaccine'].readings,
    });
    assert.equal(invalidProfile.status, 200);
    const invalidBody = await invalidProfile.json();
    assert.equal(invalidBody.verdict, 'NEEDS REVIEW');
    assert.equal(invalidBody.confidence, 0);
    assert.ok(
      invalidBody.dataQuality.issues.some((issue) => issue.code === 'invalid_profile'),
    );

    const badCsv = await postTool(base, {
      profileId: 'vaccine-2-8',
      csvText: 'timestamp,tempC\n2026-12-08T00:00:00,4.1',
    });
    assert.equal(badCsv.status, 400);
    const badCsvBody = await badCsv.json();
    assert.equal(badCsvBody.error.code, 'BAD_CSV');
    assert.equal('verdict' in badCsvBody, false);

    const ambiguous = await postTool(base, {
      profileId: 'vaccine-2-8',
      readings: [],
      csvText: 'timestamp,tempC\n2026-12-08T00:00:00Z,4.1',
    });
    assert.equal(ambiguous.status, 400);
    assert.equal((await ambiguous.json()).error.code, 'TOOL_INPUT');

    const method = await fetch(`${base}/api/tool/evaluate_shipment`, { method: 'PUT' });
    assert.equal(method.status, 405);
    assert.equal(method.headers.get('allow'), 'GET, POST');
  });
});

test('custom profile overrides recompute through the same rules and fail closed when invalid', async () => {
  await withServer({ geminiApiKey: '' }, async (base) => {
    const baseReport = await (
      await postEvaluation(base, { shipmentId: 'excursion-insulin' })
    ).json();
    assert.equal(baseReport.verdict, 'QUARANTINE');

    const edited = await (
      await postEvaluation(base, {
        shipmentId: 'excursion-insulin',
        profile: {
          maxExcursionMinutes: 300,
          discardExcursionMinutes: 400,
          name: 'Insulin cold chain (edited)',
        },
      })
    ).json();
    assert.equal(edited.verdict, 'KEEP');
    assert.equal(edited.confidence, 100);
    assert.equal(edited.profile.maxExcursionMinutes, 300);
    assert.equal(edited.profile.name, 'Insulin cold chain (edited)');

    const invalid = await (
      await postEvaluation(base, {
        shipmentId: 'excursion-insulin',
        profile: { allowedMinC: 9 },
      })
    ).json();
    assert.equal(invalid.verdict, 'NEEDS REVIEW');
    assert.equal(invalid.confidence, 0);
    assert.ok(invalid.dataQuality.issues.some((issue) => issue.code === 'invalid_profile'));

    const after = await (
      await postEvaluation(base, { shipmentId: 'excursion-insulin' })
    ).json();
    assert.equal(after.verdict, 'QUARANTINE');
    assert.equal(after.profile.maxExcursionMinutes, 30);
  });
});

test('profile previews use the deterministic template and never call Gemini', async () => {
  const secret = 'unit-test-preview-key-not-real';
  let calls = 0;

  await withServer(
    {
      geminiApiKey: secret,
      explanationFetchImpl: async () => {
        calls += 1;
        throw new Error('preview must not call Gemini');
      },
    },
    async (base) => {
      const response = await postEvaluation(base, {
        shipmentId: 'clean-vaccine',
        profile: { allowedMaxC: 9 },
        explanationMode: 'template',
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(calls, 0);
      assert.equal(body.verdict, 'KEEP');
      assert.equal(body.explanation.source, 'template');
      assert.match(body.explanation.label, /profile preview/i);
      assert.equal(JSON.stringify(body).includes(secret), false);
    },
  );
});
