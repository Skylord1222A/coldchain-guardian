import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateShipment, ENGINE_VERSION } from './lib/rules.js';
import { buildTemplateExplanation, explainReport } from './lib/explanation.js';
import { CsvError, parseReadingsCsv } from './lib/csv.js';
import {
  TOOL_DEFINITION,
  ToolInputError,
  evaluateToolInput,
  mergeProfile,
} from './lib/tool.js';
import {
  searchRelatedTools,
  WELLKNOWN_DOCS_URL,
} from './lib/wellknown.js';
import {
  profiles,
  getShipment,
  listShipmentSummaries,
  listProfileSummaries,
} from './data/fixtures.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');
const DEFAULT_PORT = 4780;
const BODY_LIMIT_BYTES = 16 * 1024;
const CSV_BODY_LIMIT_BYTES = 512 * 1024;
const MAX_CSV_TEXT_CHARS = 200000;
const WELLKNOWN_CACHE_MS = 5 * 60 * 1000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
};

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

function readJsonBody(req, limitBytes = BODY_LIMIT_BYTES) {
  return new Promise((resolvePromise, rejectPromise) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limitBytes) {
        tooLarge = true;
        rejectPromise(Object.assign(new Error('Request body too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      if (chunks.length === 0) return resolvePromise({});
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        rejectPromise(Object.assign(new Error('Request body must be valid JSON'), { status: 400 }));
      }
    });

    req.on('error', rejectPromise);
  });
}

async function serveStatic(req, res, pathname) {
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = normalize(join(PUBLIC_DIR, relativePath));

  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${sep}`)) {
    sendError(res, 404, 'NOT_FOUND', 'File not found.');
    return;
  }

  try {
    const file = await readFile(filePath);
    const extension = extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[extension] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', file.length);
    if (extension === '.csv') {
      const filename = filePath.split(sep).pop().replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    }
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(file);
  } catch {
    sendError(res, 404, 'NOT_FOUND', 'File not found.');
  }
}

function buildUploadedShipment(readings, profile, sequence) {
  const first = readings[0];
  const last = readings[readings.length - 1];
  return {
    id: `upload-${sequence}`,
    label: `Uploaded ${profile.name} log`,
    scenario: 'User-supplied logger CSV evaluated with the selected product profile.',
    demoGoal: 'UPLOADED',
    productName: 'Uploaded logger data',
    lot: null,
    productProfileId: profile.id,
    loggerId: 'UPLOADED-CSV',
    carrier: null,
    origin: null,
    destination: null,
    expectedStart: first.t,
    expectedEnd: last.t,
    dataMode: 'upload',
    dataLabel: 'UPLOADED LOGGER DATA',
    readings,
    kind: 'upload',
  };
}

function previewExplanation(report) {
  return {
    source: 'template',
    label: 'Deterministic template (profile preview; no AI call)',
    text: buildTemplateExplanation(report),
    model: null,
  };
}

function createRequestHandler(options) {
  const {
    geminiApiKey = process.env.GEMINI_API_KEY,
    geminiModel = process.env.GEMINI_MODEL || 'gemini-flash-latest',
    explanationFetchImpl,
    wellknownFetchImpl,
  } = options;

  let wellknownCache = null;
  let uploadSequence = 0;

  return async function handleRequest(req, res) {
    applySecurityHeaders(res);

    let url;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendError(res, 400, 'BAD_REQUEST', 'Invalid request URL.');
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      sendError(res, 400, 'BAD_REQUEST', 'Invalid request path.');
      return;
    }

    if (pathname === '/api/health') {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET for this endpoint.');
        return;
      }
      sendJson(res, 200, {
        status: 'ok',
        engine: 'deterministic',
        engineVersion: ENGINE_VERSION,
        aiConfigured: Boolean(geminiApiKey && String(geminiApiKey).trim()),
        demoDataOnly: true,
        wellknown: { enabled: true, docs: WELLKNOWN_DOCS_URL },
      });
      return;
    }

    if (pathname === '/api/shipments') {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET for this endpoint.');
        return;
      }
      sendJson(res, 200, {
        dataMode: 'mock',
        dataLabel: 'SIMULATED DEMO DATA',
        shipments: listShipmentSummaries(),
      });
      return;
    }

    if (pathname === '/api/profiles') {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET for this endpoint.');
        return;
      }
      sendJson(res, 200, { profiles: listProfileSummaries() });
      return;
    }

    if (pathname === '/api/evaluate-csv') {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST for this endpoint.');
        return;
      }

      let body;
      try {
        body = await readJsonBody(req, CSV_BODY_LIMIT_BYTES);
      } catch (error) {
        sendError(res, error.status ?? 400, 'BAD_REQUEST', error.message);
        return;
      }

      const profileId = typeof body?.profileId === 'string' ? body.profileId.trim() : '';
      const profile = profiles[profileId];
      if (!profile) {
        sendError(
          res,
          400,
          'UNKNOWN_PROFILE',
          'Choose a valid product profile: vaccine-2-8, insulin-2-8, or chilled-food-0-4.',
        );
        return;
      }

      const csvText = typeof body?.csvText === 'string' ? body.csvText : '';
      if (!csvText.trim()) {
        sendError(res, 400, 'BAD_CSV', 'The CSV is empty. Provide a header and at least one reading.');
        return;
      }
      if (csvText.length > MAX_CSV_TEXT_CHARS) {
        sendError(
          res,
          413,
          'CSV_TOO_LARGE',
          `The CSV is too large. The limit is ${MAX_CSV_TEXT_CHARS} characters.`,
        );
        return;
      }

      let parsed;
      try {
        parsed = parseReadingsCsv(csvText);
      } catch (error) {
        if (error instanceof CsvError) {
          sendJson(res, 400, {
            error: {
              code: 'BAD_CSV',
              message: error.message,
              csvCode: error.code,
              row: error.row,
            },
          });
          return;
        }
        throw error;
      }

      uploadSequence += 1;
      const shipment = buildUploadedShipment(parsed.readings, profile, uploadSequence);
      const report = evaluateShipment(shipment, profile);
      const explanation = await explainReport(report, {
        apiKey: geminiApiKey,
        model: geminiModel,
        fetchImpl: explanationFetchImpl,
      });

      sendJson(res, 200, { ...report, explanation });
      return;
    }

    if (pathname === '/api/tool/evaluate_shipment') {
      if (req.method === 'GET') {
        sendJson(res, 200, { tool: TOOL_DEFINITION });
        return;
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET for the tool definition or POST to evaluate.');
        return;
      }

      let body;
      try {
        body = await readJsonBody(req, CSV_BODY_LIMIT_BYTES);
      } catch (error) {
        sendError(res, error.status ?? 400, 'BAD_REQUEST', error.message);
        return;
      }

      let result;
      try {
        result = evaluateToolInput(body);
      } catch (error) {
        if (error instanceof CsvError) {
          sendJson(res, 400, {
            error: {
              code: 'BAD_CSV',
              message: error.message,
              csvCode: error.code,
              row: error.row,
            },
          });
          return;
        }
        if (error instanceof ToolInputError) {
          sendError(res, 400, error.code, error.message);
          return;
        }
        throw error;
      }

      sendJson(res, 200, result);
      return;
    }

    if (pathname === '/api/evaluate') {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST for this endpoint.');
        return;
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        sendError(res, error.status ?? 400, 'BAD_REQUEST', error.message);
        return;
      }

      const shipmentId = typeof body?.shipmentId === 'string' ? body.shipmentId.trim() : '';
      if (!shipmentId) {
        sendError(res, 400, 'BAD_REQUEST', 'A shipmentId is required.');
        return;
      }

      const shipment = getShipment(shipmentId);
      if (!shipment) {
        sendError(res, 404, 'SHIPMENT_NOT_FOUND', 'Unknown built-in shipment ID.');
        return;
      }

      const baseProfile = profiles[shipment.productProfileId];
      const hasProfileOverride =
        body?.profile && typeof body.profile === 'object' && !Array.isArray(body.profile);
      const profile = hasProfileOverride
        ? mergeProfile(baseProfile, body.profile)
        : baseProfile;
      const report = evaluateShipment(shipment, profile);
      const explanation =
        body?.explanationMode === 'template'
          ? previewExplanation(report)
          : await explainReport(report, {
              apiKey: geminiApiKey,
              model: geminiModel,
              fetchImpl: explanationFetchImpl,
            });

      sendJson(res, 200, { ...report, explanation });
      return;
    }

    if (pathname === '/api/wellknown/related') {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET for this endpoint.');
        return;
      }

      if (!wellknownCache || Date.now() > wellknownCache.expiresAt) {
        const data = await searchRelatedTools({ fetchImpl: wellknownFetchImpl });
        if (data.ok) {
          wellknownCache = { expiresAt: Date.now() + WELLKNOWN_CACHE_MS, data };
        }
        sendJson(res, 200, {
          ...data,
          note: 'Optional discovery only. Wellknown results never affect a ColdChain Guardian verdict.',
        });
        return;
      }
      sendJson(res, 200, {
        ...wellknownCache.data,
        note: 'Optional discovery only. Wellknown results never affect a ColdChain Guardian verdict.',
      });
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendError(res, 404, 'NOT_FOUND', 'Unknown API endpoint.');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Static files are read-only.');
      return;
    }

    await serveStatic(req, res, pathname);
  };
}

export function createAppServer(options = {}) {
  const handler = createRequestHandler(options);
  return createServer((req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) {
        sendError(res, 500, 'INTERNAL', 'Unexpected server error.');
      } else {
        res.end();
      }
    });
  });
}

export function startServer() {
  const port = Number.parseInt(process.env.PORT || '', 10) || DEFAULT_PORT;
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();

  server.listen(port, host, () => {
    console.log(`[coldchain] listening on http://${host}:${port}`);
    console.log('[coldchain] built-in shipments are simulated demo data');
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

const isDirectRun =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  startServer();
}