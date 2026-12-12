const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-flash-latest';
const DEFAULT_TIMEOUT_MS = 15000;

function safeModelName(model) {
  return String(model || DEFAULT_MODEL).replace(/[^a-zA-Z0-9._-]/g, '') || DEFAULT_MODEL;
}

function safeReason(error) {
  if (error?.name === 'AbortError') return 'request timed out';
  if (typeof error?.message === 'string' && /^HTTP \d{3}$/.test(error.message)) {
    return error.message;
  }
  if (error?.message === 'Gemini returned no text') return 'Gemini returned no text';
  return 'network or response error';
}

function dataModeSentence(report) {
  if (report.dataMode === 'mock') {
    return 'This is simulated demo data, not a real shipment.';
  }
  if (report.dataMode === 'upload') {
    return 'This report uses uploaded logger data; verify the file source and integrity.';
  }
  return 'The data mode is unverified.';
}

export function buildTemplateExplanation(report) {
  const mockSentence = dataModeSentence(report);

  const keyEvidence = report.evidence
    .filter((item) =>
      ['excursion', 'freeze', 'gap'].includes(item.type),
    )
    .slice(0, 3)
    .map((item) => item.message);

  const dataIssues = (report.dataQuality?.issues ?? [])
    .slice(0, 2)
    .map((issue) => issue.message);

  const evidenceSentence =
    keyEvidence.length > 0
      ? `Key evidence: ${keyEvidence.join(' ')}`
      : dataIssues.length > 0
        ? `Data-quality evidence: ${dataIssues.join(' ')}`
        : 'No excursion, freeze, or logger-gap evidence was recorded.';

  return `${report.verdict}. ${report.rationale} Confidence: ${report.confidence}%. ${evidenceSentence} ${mockSentence} ${report.recommendedNextStep} This report applies the supplied product profile and does not replace a pharmacist's or quality lead's decision.`;
}

function promptPayload(report) {
  return {
    verdict: report.verdict,
    confidence: report.confidence,
    rationale: report.rationale,
    dataMode: report.dataMode,
    dataLabel: report.dataLabel,
    product: report.shipment.productName,
    profile: {
      name: report.profile.name,
      allowedMinC: report.profile.allowedMinC,
      allowedMaxC: report.profile.allowedMaxC,
      maxExcursionMinutes: report.profile.maxExcursionMinutes,
      freezeThresholdC: report.profile.freezeThresholdC,
      maxFreezeMinutes: report.profile.maxFreezeMinutes,
      maxGapMinutes: report.profile.maxGapMinutes,
    },
    excursion: {
      totalMinutes: report.excursion.totalMinutes,
      peakC: report.excursion.peakC,
      minC: report.excursion.minC,
      freezeMinutes: report.excursion.freezeMinutes,
    },
    dataQuality: {
      ok: report.dataQuality.ok,
      readingCount: report.dataQuality.readingCount,
      gapMinutes: report.dataQuality.gapMinutes,
      faults: report.dataQuality.faults,
      issues: report.dataQuality.issues.map((issue) => ({
        code: issue.code,
        message: issue.message,
      })),
    },
    evidence: report.evidence.map((item) => ({
      type: item.type,
      message: item.message,
    })),
    recommendedNextStep: report.recommendedNextStep,
  };
}

export function buildGeminiPrompt(report) {
  return [
    'Write a short operational explanation for a cold-chain temperature report.',
    'The verdict, confidence, and evidence were already computed by deterministic code.',
    'Do not change or re-derive the verdict, confidence, or thresholds. Never add a different verdict label.',
    'Use only the facts in the JSON below. Do not invent temperatures, times, products, rules, or patient data.',
    'If the data mode is mock, say plainly that this is simulated demo data, not a real shipment.',
    'If the data mode is upload, say that the report uses uploaded logger data and that the file source should be verified.',
    'Write 3 to 5 plain sentences covering: the verdict, the key temperature or gap evidence, and the recommended next step.',
    'Do not give medical advice. Say that a pharmacist or quality lead makes the final release decision.',
    '',
    'Report JSON:',
    JSON.stringify(promptPayload(report), null, 2),
  ].join('\n');
}

export async function explainReport(report, options = {}) {
  const {
    apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_MODEL || DEFAULT_MODEL,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const template = buildTemplateExplanation(report);
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';

  if (!key) {
    return {
      source: 'template',
      label: 'Template fallback (no Gemini key configured)',
      text: template,
      model: null,
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      source: 'template',
      label: 'Template fallback (Gemini unavailable)',
      text: template,
      model: safeModelName(model),
      reason: 'fetch is unavailable in this runtime',
    };
  }

  const selectedModel = safeModelName(model);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(
      `${GEMINI_ENDPOINT}/${selectedModel}:generateContent`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: buildGeminiPrompt(report) }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 400,
          },
        }),
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    const text = (data?.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part?.text)
      .filter((part) => typeof part === 'string' && part.trim().length > 0)
      .join('\n')
      .trim();

    if (!text) {
      throw new Error('Gemini returned no text');
    }

    return {
      source: 'gemini',
      label: 'Gemini explanation',
      text,
      model: selectedModel,
    };
  } catch (error) {
    return {
      source: 'template',
      label: 'Template fallback (Gemini unavailable)',
      text: template,
      model: selectedModel,
      reason: safeReason(error),
    };
  } finally {
    clearTimeout(timer);
  }
}