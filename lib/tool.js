import { ENGINE_VERSION, evaluateShipment } from './rules.js';
import { parseReadingsCsv } from './csv.js';
import { profiles } from '../data/fixtures.js';

export const TOOL_NAME = 'evaluate_shipment';
export const TOOL_VERSION = '1.0.0';

const PROFILE_FIELDS = [
  'allowedMinC',
  'allowedMaxC',
  'maxExcursionMinutes',
  'discardExcursionMinutes',
  'discardPeakC',
  'freezeThresholdC',
  'maxFreezeMinutes',
  'discardFreezeMinutes',
  'maxGapMinutes',
  'expectedIntervalMinutes',
];

const PROFILE_KEYS = [...PROFILE_FIELDS, 'id', 'name', 'description'];

export const TOOL_DEFINITION = Object.freeze({
  name: TOOL_NAME,
  title: 'Evaluate a cold-chain shipment',
  description:
    'Run the deterministic ColdChain Guardian rules over timestamped logger readings and return a fail-closed verdict (KEEP, QUARANTINE, DISCARD, or NEEDS REVIEW) with confidence, evidence, excursion metrics, and data-quality details. Never returns KEEP when logger data is missing, malformed, or unverifiable. This tool does not call an AI model and never changes a verdict based on external services.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      profileId: {
        type: 'string',
        enum: Object.keys(profiles),
        description:
          'Built-in product profile to use as the baseline. Provide profile overrides separately if needed.',
      },
      profile: {
        type: 'object',
        description:
          'Product profile values. When profileId is set, only supplied fields override it. Without profileId, a complete profile is required: allowedMinC, allowedMaxC, maxExcursionMinutes, discardExcursionMinutes, discardPeakC, freezeThresholdC, maxFreezeMinutes, discardFreezeMinutes, maxGapMinutes, expectedIntervalMinutes. Invalid values fail closed to NEEDS REVIEW.',
        properties: Object.fromEntries(
          PROFILE_FIELDS.map((field) => [field, { type: 'number' }]),
        ),
      },
      readings: {
        type: 'array',
        description:
          'Logger readings. Use either readings or csvText, not both. Missing or non-numeric values are treated as sensor faults by the rules.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            t: { type: 'string', description: 'ISO 8601 timestamp with a timezone.' },
            tempC: { type: 'number' },
            fault: { type: 'boolean' },
          },
          required: ['t', 'tempC'],
        },
      },
      csvText: {
        type: 'string',
        description:
          'Logger CSV with timestamp and tempC columns. Timestamps must be ISO 8601 with a timezone. Malformed CSV is rejected with an error and no verdict.',
      },
      expectedStart: {
        type: 'string',
        description:
          'Optional expected shipment window start (ISO 8601). Defaults to the earliest usable reading.',
      },
      expectedEnd: {
        type: 'string',
        description:
          'Optional expected shipment window end (ISO 8601). Defaults to the latest usable reading.',
      },
      label: {
        type: 'string',
        description: 'Optional human-readable shipment label used in the result.',
      },
    },
    anyOf: [{ required: ['readings'] }, { required: ['csvText'] }],
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
});

export class ToolInputError extends Error {
  constructor(message, code = 'TOOL_INPUT') {
    super(message);
    this.name = 'ToolInputError';
    this.code = code;
  }
}

export function mergeProfile(base, overrides) {
  const merged = base && typeof base === 'object' ? { ...base } : {};
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    return merged;
  }
  for (const key of PROFILE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      merged[key] = overrides[key];
    }
  }
  return merged;
}

function windowFromReadings(readings) {
  let startMs = Number.POSITIVE_INFINITY;
  let endMs = Number.NEGATIVE_INFINITY;
  for (const reading of readings) {
    const raw = typeof reading?.t === 'string' ? reading.t : '';
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    if (ms < startMs) startMs = ms;
    if (ms > endMs) endMs = ms;
  }
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}

export function evaluateToolInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ToolInputError('The tool input must be a JSON object.');
  }

  const hasReadings = input.readings !== undefined;
  const hasCsv = input.csvText !== undefined;
  if (hasReadings === hasCsv) {
    throw new ToolInputError('Provide exactly one of readings or csvText.');
  }

  let readings;
  if (hasCsv) {
    if (typeof input.csvText !== 'string' || !input.csvText.trim()) {
      throw new ToolInputError('csvText must be a non-empty string.');
    }
    readings = parseReadingsCsv(input.csvText, { maxChars: 200000 }).readings;
  } else {
    if (!Array.isArray(input.readings)) {
      throw new ToolInputError('readings must be an array.');
    }
    readings = input.readings;
  }

  const baseProfile =
    typeof input.profileId === 'string' ? profiles[input.profileId] : undefined;
  const profile = mergeProfile(baseProfile, input.profile);
  const derivedWindow = windowFromReadings(readings);
  const expectedStart = input.expectedStart ?? derivedWindow?.start;
  const expectedEnd = input.expectedEnd ?? derivedWindow?.end;
  const label =
    typeof input.label === 'string' && input.label.trim()
      ? input.label.trim()
      : `Agent tool input · ${profile.name ?? 'custom profile'}`;

  const shipment = {
    id: 'tool-evaluate-shipment',
    label,
    scenario: 'Agent-supplied logger readings evaluated with the supplied product profile.',
    demoGoal: 'TOOL',
    productName: 'Agent-supplied logger data',
    lot: null,
    productProfileId: profile.id ?? 'custom',
    loggerId: 'TOOL-INPUT',
    carrier: null,
    origin: null,
    destination: null,
    expectedStart,
    expectedEnd,
    dataMode: 'upload',
    dataLabel: 'UPLOADED LOGGER DATA',
    readings,
    kind: 'tool',
  };

  const report = evaluateShipment(shipment, profile);
  return {
    tool: TOOL_NAME,
    toolVersion: TOOL_VERSION,
    engineVersion: ENGINE_VERSION,
    ...report,
  };
}
