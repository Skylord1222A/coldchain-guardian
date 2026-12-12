export const VERDICT_RANK = Object.freeze({
  DISCARD: 0,
  QUARANTINE: 1,
  'NEEDS REVIEW': 2,
  KEEP: 3,
});

const VERDICT_ORDER = Object.freeze(['DISCARD', 'QUARANTINE', 'NEEDS REVIEW', 'KEEP']);

function rankOf(report) {
  const rank = VERDICT_RANK[report?.verdict];
  return Number.isInteger(rank) ? rank : VERDICT_ORDER.length;
}

function labelOf(report) {
  return String(report?.shipment?.label ?? report?.shipment?.id ?? '');
}

export function sortReportsBySeverity(reports) {
  return [...(Array.isArray(reports) ? reports : [])].sort((a, b) => {
    const rankDiff = rankOf(a) - rankOf(b);
    if (rankDiff !== 0) return rankDiff;
    const confidenceDiff = (b?.confidence ?? 0) - (a?.confidence ?? 0);
    if (confidenceDiff !== 0) return confidenceDiff;
    return labelOf(a).localeCompare(labelOf(b));
  });
}

export function summarizeReports(reports) {
  const counts = Object.fromEntries(VERDICT_ORDER.map((verdict) => [verdict, 0]));
  let total = 0;
  for (const report of Array.isArray(reports) ? reports : []) {
    total += 1;
    if (Object.prototype.hasOwnProperty.call(counts, report?.verdict)) {
      counts[report.verdict] += 1;
    }
  }
  return { total, counts, order: [...VERDICT_ORDER] };
}

export function keyEvidenceText(report) {
  if (report?.verdict === 'KEEP') {
    return `All ${report?.dataQuality?.readingCount ?? 0} usable readings stayed within the allowed range.`;
  }
  const evidence = Array.isArray(report?.evidence) ? report.evidence : [];
  const priority = evidence.filter((item) =>
    ['excursion', 'freeze', 'gap'].includes(item?.type),
  );
  const chosen = priority[0] ?? evidence.find((item) => item?.type === 'data') ?? evidence[0];
  if (chosen?.message) return chosen.message;
  return report?.rationale ?? 'No evidence recorded.';
}
