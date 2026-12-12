import { evaluateShipment, durationText } from '../lib/rules.js';
import { buildTemplateExplanation } from '../lib/explanation.js';
import { profiles, shipments } from '../data/fixtures.js';

const asJson = process.argv.includes('--json');

const reports = shipments.map((shipment) => {
  const report = evaluateShipment(shipment, profiles[shipment.productProfileId]);
  return {
    ...report,
    explanation: {
      source: 'template',
      label: 'Template (CLI, AI disabled)',
      text: buildTemplateExplanation(report),
      model: null,
    },
  };
});

if (asJson) {
  console.log(JSON.stringify(reports, null, 2));
} else {
  console.log('ColdChain Guardian — deterministic evaluation');
  console.log('SIMULATED DEMO DATA — NOT A REAL SHIPMENT');
  console.log('');
  console.log(
    'Scenario'.padEnd(24),
    'Verdict'.padEnd(14),
    'Conf.'.padEnd(6),
    'Key facts',
  );
  console.log('-'.repeat(96));
  for (const report of reports) {
    const evidence =
      report.verdict === 'KEEP'
        ? `${report.dataQuality.readingCount} readings in range`
        : report.evidence
            .filter((item) => ['excursion', 'freeze', 'gap'].includes(item.type))
            .map((item) => item.message)
            .slice(0, 2)
            .join(' | ') || report.rationale;
    console.log(
      report.shipment.id.padEnd(24),
      report.verdict.padEnd(14),
      `${report.confidence}%`.padEnd(6),
      evidence,
    );
  }
  console.log('');
  console.log(
    `Total out-of-range time is forward-held between readings. Gap segments are unverifiable and always prevent KEEP.`,
  );
  console.log(
    `Example: excursion shipment out-of-range ${durationText(reports[1].excursion.totalMinutes)}, peak ${reports[1].excursion.peakC}°C.`,
  );
  console.log('Run with --json for the full machine-readable reports.');
}