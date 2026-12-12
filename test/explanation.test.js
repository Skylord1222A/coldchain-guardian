import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateShipment } from '../lib/rules.js';
import {
  buildGeminiPrompt,
  buildTemplateExplanation,
  explainReport,
} from '../lib/explanation.js';
import { profiles, shipmentsById } from '../data/fixtures.js';

function cleanReport() {
  const shipment = shipmentsById['clean-vaccine'];
  return evaluateShipment(shipment, profiles['vaccine-2-8']);
}

test('without a Gemini key, the explanation falls back to the labelled template', async () => {
  let called = false;
  const result = await explainReport(cleanReport(), {
    apiKey: '',
    fetchImpl: async () => {
      called = true;
      throw new Error('fetch must not be called without a key');
    },
  });

  assert.equal(called, false);
  assert.equal(result.source, 'template');
  assert.match(result.label, /no Gemini key/i);
  assert.equal(result.model, null);
  assert.equal(result.reason, undefined);
  assert.match(result.text, /^KEEP\./);
  assert.match(result.text, /simulated demo data/i);
  assert.match(result.text, /does not replace a pharmacist/i);
});

test('the template explanation includes the locked verdict, confidence, and evidence', () => {
  const text = buildTemplateExplanation(cleanReport());
  assert.match(text, /^KEEP\./);
  assert.match(text, /Confidence: 100%/);
  assert.match(text, /This is simulated demo data, not a real shipment\./);
  assert.match(text, /does not replace a pharmacist/i);
  assert.match(text, /No excursion, freeze, or logger-gap evidence was recorded\./);
  assert.equal(text.split('All 49 usable readings stayed within 2–8°C').length - 1, 1);
  assert.doesNotMatch(text, /undefined/);
});

test('Gemini success uses the header key, never the URL, and returns its text', async () => {
  const key = 'unit-test-gemini-key-not-real';
  let captured = null;

  const result = await explainReport(cleanReport(), {
    apiKey: key,
    model: 'gemini-test',
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: 'Deterministic verdict: KEEP. This is simulated demo data, not a real shipment.',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  assert.ok(captured);
  assert.equal(
    captured.url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
  );
  assert.equal(captured.url.includes(key), false);
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers['x-goog-api-key'], key);
  assert.equal(captured.init.headers['content-type'], 'application/json');

  const promptBody = JSON.parse(captured.init.body);
  assert.equal(promptBody.contents[0].role, 'user');
  assert.equal(promptBody.generationConfig.temperature, 0.2);
  assert.ok(promptBody.contents[0].parts[0].text.includes('Do not change or re-derive the verdict'));
  assert.ok(promptBody.contents[0].parts[0].text.includes('SIMULATED DEMO DATA'));

  assert.equal(result.source, 'gemini');
  assert.equal(result.model, 'gemini-test');
  assert.match(result.text, /Deterministic verdict: KEEP/);
});

test('Gemini failure falls back to the template and reports only a safe reason', async () => {
  const key = 'unit-test-gemini-key-not-real';
  let calls = 0;

  const result = await explainReport(cleanReport(), {
    apiKey: key,
    model: 'gemini-test',
    fetchImpl: async () => {
      calls += 1;
      return new Response('upstream denied', { status: 401 });
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.source, 'template');
  assert.equal(result.reason, 'HTTP 401');
  assert.equal(result.model, 'gemini-test');
  assert.match(result.text, /^KEEP\./);
  assert.equal(JSON.stringify(result).includes(key), false);
});

test('a model name cannot inject URL characters', async () => {
  let requestedUrl = null;
  await explainReport(cleanReport(), {
    apiKey: 'unit-test-gemini-key-not-real',
    model: 'gemini-test?key=secret&x=y',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Explanation.' }] } }],
        }),
        { status: 200 },
      );
    },
  });

  assert.equal(requestedUrl.includes('?'), false);
  assert.equal(requestedUrl.includes('&'), false);
  assert.equal(requestedUrl.includes('='), false);
  assert.ok(requestedUrl.includes('/models/gemini-testkeysecretxy:generateContent'));
});

test('the Gemini prompt contains the computed report and an explicit no-change instruction', () => {
  const prompt = buildGeminiPrompt(cleanReport());
  assert.match(prompt, /Do not change or re-derive the verdict/);
  assert.match(prompt, /Do not invent temperatures/);
  assert.match(prompt, /"verdict": "KEEP"/);
  assert.match(prompt, /"dataLabel": "SIMULATED DEMO DATA"/);
  assert.match(prompt, /pharmacist or quality lead/);
});
test('uploaded logger data is labelled as uploaded, not as simulated demo data', () => {
  const report = { ...cleanReport(), dataMode: 'upload' };

  const text = buildTemplateExplanation(report);
  assert.match(text, /uploaded logger data/i);
  assert.doesNotMatch(text, /simulated demo data/i);
  assert.match(text, /^KEEP\./);
  assert.match(text, /does not replace a pharmacist/i);

  const prompt = buildGeminiPrompt(report);
  assert.match(prompt, /"dataMode": "upload"/);
  assert.match(prompt, /uploaded logger data/i);
});
