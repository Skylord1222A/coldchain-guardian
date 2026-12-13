const DEMO_START = '2026-12-08T00:00:00.000Z';
const DEMO_HOURS = 24;
const DEMO_STEP_MINUTES = 30;

const normalVaccineTemps = [
  4.1, 4.4, 4.9, 5.2, 4.7, 4.0, 3.6, 4.2, 5.0, 5.5, 4.8, 4.3, 3.9, 4.6, 5.3,
  4.1,
];

const normalChilledTemps = [
  2.0, 2.2, 2.6, 3.0, 2.7, 2.1, 1.8, 2.3, 2.9, 3.2, 2.8, 2.4, 1.9, 2.5, 3.1,
  2.2,
];

export const profiles = {
  'vaccine-2-8': {
    id: 'vaccine-2-8',
    name: 'Vaccine cold chain',
    description:
      'Example 2–8°C vaccine profile. Excursions are not automatically discard; the supplied profile thresholds decide review or discard.',
    allowedMinC: 2,
    allowedMaxC: 8,
    maxExcursionMinutes: 60,
    discardExcursionMinutes: 240,
    discardPeakC: 25,
    freezeThresholdC: 0,
    maxFreezeMinutes: 0,
    discardFreezeMinutes: 60,
    maxGapMinutes: 60,
    expectedIntervalMinutes: 30,
  },
  'insulin-2-8': {
    id: 'insulin-2-8',
    name: 'Insulin cold chain',
    description:
      'Example 2–8°C insulin profile with a shorter excursion allowance than the vaccine profile.',
    allowedMinC: 2,
    allowedMaxC: 8,
    maxExcursionMinutes: 30,
    discardExcursionMinutes: 240,
    discardPeakC: 25,
    freezeThresholdC: 0,
    maxFreezeMinutes: 0,
    discardFreezeMinutes: 60,
    maxGapMinutes: 60,
    expectedIntervalMinutes: 30,
  },
  'chilled-food-0-4': {
    id: 'chilled-food-0-4',
    name: 'Chilled food',
    description:
      'Example 0–4°C chilled-food profile for prepared meal trays. Freezing is treated as an excursion.',
    allowedMinC: 0,
    allowedMaxC: 4,
    maxExcursionMinutes: 60,
    discardExcursionMinutes: 180,
    discardPeakC: 12,
    freezeThresholdC: -0.5,
    maxFreezeMinutes: 0,
    discardFreezeMinutes: 60,
    maxGapMinutes: 60,
    expectedIntervalMinutes: 30,
  },
};

function isoAt(startMs, minutes) {
  return new Date(startMs + minutes * 60000).toISOString();
}

function generateReadings({ tempAt, skipAt = () => false }) {
  const startMs = Date.parse(DEMO_START);
  const readings = [];
  for (let minute = 0; minute <= DEMO_HOURS * 60; minute += DEMO_STEP_MINUTES) {
    if (skipAt(minute)) continue;
    readings.push({
      t: isoAt(startMs, minute),
      tempC: tempAt(minute),
    });
  }
  return readings;
}

function normalVaccineTemp(minute) {
  const index = Math.floor(minute / DEMO_STEP_MINUTES);
  return normalVaccineTemps[index % normalVaccineTemps.length];
}

function normalChilledTemp(minute) {
  const index = Math.floor(minute / DEMO_STEP_MINUTES);
  return normalChilledTemps[index % normalChilledTemps.length];
}

const demoEnd = isoAt(Date.parse(DEMO_START), DEMO_HOURS * 60);

export const shipments = [
  {
    id: 'clean-vaccine',
    label: 'Clean vaccine shipment',
    scenario: 'All readings stay inside 2–8°C with complete 24-hour coverage.',
    demoGoal: 'KEEP',
    productName: 'Demo measles-rubella vaccine (fictional product)',
    lot: 'DEMO-VX-1042',
    productProfileId: 'vaccine-2-8',
    loggerId: 'DEMO-LOGGER-A1',
    carrier: 'Demo Carrier Network',
    origin: 'Demo Distribution Hub',
    destination: 'Demo Community Clinic',
    expectedStart: DEMO_START,
    expectedEnd: demoEnd,
    dataMode: 'mock',
    dataLabel: 'SIMULATED DEMO DATA',
    readings: generateReadings({ tempAt: normalVaccineTemp }),
  },
  {
    id: 'excursion-insulin',
    label: 'Insulin heat excursion',
    scenario:
      'Recorded readings reach 14°C for three consecutive hours during a 24-hour shipment.',
    demoGoal: 'QUARANTINE',
    productName: 'Demo insulin glargine 100 U/mL (fictional product)',
    lot: 'DEMO-IN-7782',
    productProfileId: 'insulin-2-8',
    loggerId: 'DEMO-LOGGER-A2',
    carrier: 'Demo Carrier Network',
    origin: 'Demo Distribution Hub',
    destination: 'Demo Community Pharmacy',
    expectedStart: DEMO_START,
    expectedEnd: demoEnd,
    dataMode: 'mock',
    dataLabel: 'SIMULATED DEMO DATA',
    readings: generateReadings({
      tempAt: (minute) => {
        if (minute >= 600 && minute <= 750) return 14.0;
        return normalVaccineTemp(minute);
      },
    }),
  },
  {
    id: 'gap-chilled-food',
    label: 'Chilled food logger gap',
    scenario:
      'Five hours of logger data are missing from an otherwise in-range chilled-food shipment.',
    demoGoal: 'NEEDS REVIEW',
    productName: 'Demo chilled meal trays (fictional product)',
    lot: 'DEMO-FD-3320',
    productProfileId: 'chilled-food-0-4',
    loggerId: 'DEMO-LOGGER-A3',
    carrier: 'Demo Carrier Network',
    origin: 'Demo Distribution Hub',
    destination: 'Demo Regional Food Bank',
    expectedStart: DEMO_START,
    expectedEnd: demoEnd,
    dataMode: 'mock',
    dataLabel: 'SIMULATED DEMO DATA',
    readings: generateReadings({
      tempAt: normalChilledTemp,
      skipAt: (minute) => minute > 480 && minute < 780,
    }),
  },
  {
    id: 'discard-chilled-food',
    label: 'Chilled food severe excursion',
    scenario:
      'Recorded readings reach 15°C for six consecutive hours, far beyond the chilled-food discard thresholds.',
    demoGoal: 'DISCARD',
    productName: 'Demo chilled meal trays (fictional product)',
    lot: 'DEMO-FD-9914',
    productProfileId: 'chilled-food-0-4',
    loggerId: 'DEMO-LOGGER-A4',
    carrier: 'Demo Carrier Network',
    origin: 'Demo Distribution Hub',
    destination: 'Demo Regional Food Bank',
    expectedStart: DEMO_START,
    expectedEnd: demoEnd,
    dataMode: 'mock',
    dataLabel: 'SIMULATED DEMO DATA',
    readings: generateReadings({
      tempAt: (minute) => {
        if (minute >= 360 && minute < 720) return 15.0;
        return normalChilledTemp(minute);
      },
    }),
  },
];

export const shipmentsById = Object.fromEntries(
  shipments.map((shipment) => [shipment.id, shipment]),
);

export function getShipment(id) {
  return shipmentsById[id] ?? null;
}

export function listShipmentSummaries() {
  return shipments.map((shipment) => {
    const profile = profiles[shipment.productProfileId];
    return {
      id: shipment.id,
      label: shipment.label,
      scenario: shipment.scenario,
      demoGoal: shipment.demoGoal,
      productName: shipment.productName,
      lot: shipment.lot,
      productProfileId: shipment.productProfileId,
      profileName: profile.name,
      allowedMinC: profile.allowedMinC,
      allowedMaxC: profile.allowedMaxC,
      maxExcursionMinutes: profile.maxExcursionMinutes,
      maxGapMinutes: profile.maxGapMinutes,
      loggerId: shipment.loggerId,
      origin: shipment.origin,
      destination: shipment.destination,
      expectedStart: shipment.expectedStart,
      expectedEnd: shipment.expectedEnd,
      dataMode: shipment.dataMode,
      dataLabel: shipment.dataLabel,
      kind: 'demo',
    };
  });
}

export function listProfileSummaries() {
  return Object.values(profiles).map((profile) => ({
    id: profile.id,
    name: profile.name,
    description: profile.description,
    allowedMinC: profile.allowedMinC,
    allowedMaxC: profile.allowedMaxC,
    maxExcursionMinutes: profile.maxExcursionMinutes,
    discardExcursionMinutes: profile.discardExcursionMinutes,
    discardPeakC: profile.discardPeakC,
    freezeThresholdC: profile.freezeThresholdC,
    maxFreezeMinutes: profile.maxFreezeMinutes,
    discardFreezeMinutes: profile.discardFreezeMinutes,
    maxGapMinutes: profile.maxGapMinutes,
    expectedIntervalMinutes: profile.expectedIntervalMinutes,
  }));
}