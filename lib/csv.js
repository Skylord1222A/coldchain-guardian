const MAX_ROWS_DEFAULT = 5000;
const MAX_CHARS_DEFAULT = 500000;

const TIMESTAMP_ALIASES = new Set([
  'timestamp',
  'time',
  'datetime',
  'date_time',
  't',
  'logged_at',
  'loggedat',
]);

const TEMP_ALIASES = new Set([
  'tempc',
  'temp_c',
  'temp',
  'temperature',
  'temperature_c',
  'temperaturec',
  'celsius',
]);

const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

const NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

export class CsvError extends Error {
  constructor(code, message, row = null) {
    super(message);
    this.name = 'CsvError';
    this.code = code;
    this.row = row;
  }
}

function clip(value) {
  const text = String(value ?? '');
  return text.length > 48 ? `${text.slice(0, 45)}...` : text;
}

function normalizeHeader(value) {
  return String(value ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function splitCsvLine(line, row) {
  const fields = [];
  let current = '';
  let quoted = false;
  let fieldStarted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"') {
      if (fieldStarted) {
        throw new CsvError('CSV_QUOTE', `Row ${row}: unexpected quote inside a field.`, row);
      }
      quoted = true;
      fieldStarted = true;
      continue;
    }
    if (char === ',') {
      fields.push(current);
      current = '';
      fieldStarted = false;
      continue;
    }
    current += char;
    if (char.trim() !== '') fieldStarted = true;
  }

  if (quoted) {
    throw new CsvError('CSV_QUOTE', `Row ${row}: a quoted field is not closed.`, row);
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}

function parseTimestamp(raw, row) {
  const value = String(raw ?? '').trim();
  if (!value) {
    throw new CsvError('CSV_TIMESTAMP', `Row ${row}: the timestamp is empty.`, row);
  }
  if (!TIMESTAMP_PATTERN.test(value)) {
    throw new CsvError(
      'CSV_TIMESTAMP',
      `Row ${row}: invalid timestamp "${clip(value)}". Use ISO 8601 with a timezone, for example 2026-12-08T00:00:00.000Z.`,
      row,
    );
  }

  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  const time = value.match(/[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  const validCalendar =
    calendar.getUTCFullYear() === year &&
    calendar.getUTCMonth() === month - 1 &&
    calendar.getUTCDate() === day;
  const validClock =
    time && Number(time[1]) <= 23 && Number(time[2]) <= 59 && Number(time[3] ?? 0) <= 59;
  if (!validCalendar || !validClock) {
    throw new CsvError(
      'CSV_TIMESTAMP',
      `Row ${row}: timestamp "${clip(value)}" is not a real date and time.`,
      row,
    );
  }

  const ms = Date.parse(value.replace(' ', 'T'));
  if (!Number.isFinite(ms)) {
    throw new CsvError(
      'CSV_TIMESTAMP',
      `Row ${row}: timestamp "${clip(value)}" is not a real date and time.`,
      row,
    );
  }
  return ms;
}

function parseTemperature(raw, row) {
  const value = String(raw ?? '').trim();
  if (!value) {
    throw new CsvError('CSV_TEMP', `Row ${row}: the temperature is empty.`, row);
  }
  if (!NUMBER_PATTERN.test(value)) {
    throw new CsvError(
      'CSV_TEMP',
      `Row ${row}: invalid temperature "${clip(value)}". Use a number in degrees Celsius, for example 4.1.`,
      row,
    );
  }
  const temperature = Number(value);
  if (!Number.isFinite(temperature)) {
    throw new CsvError(
      'CSV_TEMP',
      `Row ${row}: temperature "${clip(value)}" is not a finite number.`,
      row,
    );
  }
  return temperature;
}

export function parseReadingsCsv(text, options = {}) {
  const { maxRows = MAX_ROWS_DEFAULT, maxChars = MAX_CHARS_DEFAULT } = options;
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new CsvError('CSV_EMPTY', 'The CSV is empty. Provide a header and at least one reading.');
  }
  if (text.length > maxChars) {
    throw new CsvError(
      'CSV_TOO_LARGE',
      `The CSV is too large (${text.length} characters). The limit is ${maxChars}.`,
    );
  }

  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  let header = null;
  let timeIndex = -1;
  let tempIndex = -1;
  const readings = [];

  for (let index = 0; index < lines.length; index += 1) {
    const row = index + 1;
    if (lines[index].trim() === '') continue;
    const fields = splitCsvLine(lines[index], row);

    if (!header) {
      header = fields.map(normalizeHeader);
      timeIndex = header.findIndex((name) => TIMESTAMP_ALIASES.has(name));
      tempIndex = header.findIndex((name) => TEMP_ALIASES.has(name));
      if (timeIndex === -1 || tempIndex === -1) {
        throw new CsvError(
          'CSV_HEADER',
          `Row ${row}: the header must include a timestamp column and a tempC column. Found: ${
            fields.length ? fields.map((field) => clip(field)).join(', ') : 'nothing'
          }.`,
          row,
        );
      }
      continue;
    }

    const requiredIndex = Math.max(timeIndex, tempIndex);
    if (fields.length <= requiredIndex) {
      throw new CsvError(
        'CSV_COLUMNS',
        `Row ${row}: expected at least ${requiredIndex + 1} columns but found ${fields.length}.`,
        row,
      );
    }
    if (readings.length >= maxRows) {
      throw new CsvError(
        'CSV_TOO_MANY_ROWS',
        `Row ${row}: the CSV has more than the ${maxRows} reading limit.`,
        row,
      );
    }

    const ms = parseTimestamp(fields[timeIndex], row);
    const tempC = parseTemperature(fields[tempIndex], row);
    readings.push({ t: new Date(ms).toISOString(), tempC });
  }

  if (!header) {
    throw new CsvError('CSV_EMPTY', 'The CSV is empty. Provide a header and at least one reading.');
  }
  if (readings.length === 0) {
    throw new CsvError('CSV_NO_ROWS', 'The CSV header is present but there are no reading rows.');
  }

  readings.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  return { readings, rowCount: readings.length };
}

export function readingsToCsv(readings) {
  const header = 'timestamp,tempC';
  const rows = (Array.isArray(readings) ? readings : []).map((reading) => {
    const ms = Date.parse(String(reading?.t ?? ''));
    if (!Number.isFinite(ms)) {
      throw new Error(`Cannot export an invalid timestamp: ${clip(reading?.t)}`);
    }
    if (typeof reading?.tempC !== 'number' || !Number.isFinite(reading.tempC)) {
      throw new Error(`Cannot export an invalid temperature for ${clip(reading?.t)}.`);
    }
    return `${new Date(ms).toISOString()},${reading.tempC}`;
  });
  return [header, ...rows].join('\n');
}
