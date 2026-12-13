export const PROFILE_EDITOR_FIELDS = Object.freeze([
  { key: 'allowedMinC', label: 'Allowed min °C', step: '0.1' },
  { key: 'allowedMaxC', label: 'Allowed max °C', step: '0.1' },
  { key: 'maxExcursionMinutes', label: 'Excursion allowance (min)', step: '1' },
  { key: 'discardExcursionMinutes', label: 'Discard after (min)', step: '1' },
  { key: 'discardPeakC', label: 'Discard peak °C', step: '0.1' },
]);

function parseNumber(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function profileInputValues(profile) {
  const values = {};
  for (const field of PROFILE_EDITOR_FIELDS) {
    values[field.key] = Number.isFinite(profile?.[field.key]) ? String(profile[field.key]) : '';
  }
  return values;
}

export function buildEditedProfile(base, values) {
  const name = base?.name ? `${base.name} (edited)` : 'Custom profile (edited)';
  const next = { ...(base ?? {}), name };
  for (const field of PROFILE_EDITOR_FIELDS) {
    next[field.key] = parseNumber(values?.[field.key]);
  }
  return next;
}

export function isProfileEdited(base, edited) {
  return PROFILE_EDITOR_FIELDS.some((field) => base?.[field.key] !== edited?.[field.key]);
}
