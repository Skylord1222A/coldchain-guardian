import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateShipment } from '../lib/rules.js';
import { profiles, shipmentsById } from '../data/fixtures.js';
import {
  PROFILE_EDITOR_FIELDS,
  buildEditedProfile,
  isProfileEdited,
  profileInputValues,
} from '../public/profile-editor.js';

test('the editor fields default to the current profile values', () => {
  const values = profileInputValues(profiles['insulin-2-8']);
  assert.deepEqual(
    PROFILE_EDITOR_FIELDS.map((field) => field.key),
    [
      'allowedMinC',
      'allowedMaxC',
      'maxExcursionMinutes',
      'discardExcursionMinutes',
      'discardPeakC',
    ],
  );
  assert.deepEqual(values, {
    allowedMinC: '2',
    allowedMaxC: '8',
    maxExcursionMinutes: '30',
    discardExcursionMinutes: '240',
    discardPeakC: '25',
  });
});

test('editing the excursion allowance recomputes the same rules to KEEP', () => {
  const shipment = shipmentsById['excursion-insulin'];
  const base = profiles['insulin-2-8'];
  const edited = buildEditedProfile(base, {
    allowedMinC: '2',
    allowedMaxC: '8',
    maxExcursionMinutes: '300',
    discardExcursionMinutes: '400',
    discardPeakC: '25',
  });

  assert.equal(edited.name, 'Insulin cold chain (edited)');
  assert.equal(edited.maxExcursionMinutes, 300);
  assert.equal(edited.freezeThresholdC, base.freezeThresholdC);
  assert.equal(isProfileEdited(base, edited), true);

  assert.equal(evaluateShipment(shipment, base).verdict, 'QUARANTINE');
  const editedReport = evaluateShipment(shipment, edited);
  assert.equal(editedReport.verdict, 'KEEP');
  assert.equal(editedReport.confidence, 100);
  assert.equal(editedReport.profile.maxExcursionMinutes, 300);
});

test('blank or contradictory edits fail closed to NEEDS REVIEW', () => {
  const shipment = shipmentsById['clean-vaccine'];
  const base = profiles['vaccine-2-8'];
  const blank = buildEditedProfile(base, { allowedMinC: '', allowedMaxC: '8' });
  assert.equal(blank.allowedMinC, null);
  assert.equal(evaluateShipment(shipment, blank).verdict, 'NEEDS REVIEW');

  const inverted = buildEditedProfile(base, { allowedMinC: '9', allowedMaxC: '8' });
  const report = evaluateShipment(shipment, inverted);
  assert.equal(report.verdict, 'NEEDS REVIEW');
  assert.equal(report.confidence, 0);
  assert.ok(report.dataQuality.issues.some((issue) => issue.code === 'invalid_profile'));
});

test('isProfileEdited ignores non-editable fields and edits reset cleanly', () => {
  const base = profiles['chilled-food-0-4'];
  const same = buildEditedProfile(base, profileInputValues(base));
  assert.equal(isProfileEdited(base, same), false);
  assert.equal(isProfileEdited(base, { ...base, name: 'Different name' }), false);
  assert.equal(isProfileEdited(base, { ...base, discardPeakC: 13 }), true);
});
