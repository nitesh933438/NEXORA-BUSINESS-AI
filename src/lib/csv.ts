const MAX_CSV_BYTES_DEFAULT = 512 * 1024;
const DANGEROUS_CSV_PREFIX_REGEX = /^[=+\-@\t\r]/;
const LEADING_WHITESPACE_OR_ZERO_WIDTH_REGEX = /^[\s\u00A0\u1680\u180E\u2000-\u200D\u2028\u2029\u202F\u205F\u3000\uFEFF]+/;
const SAFE_NEGATIVE_NUMBER_REGEX = /^-\d+(?:\.\d+)?$/;

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export const MAX_CSV_BYTES = MAX_CSV_BYTES_DEFAULT;

/**
 * Computes exact UTF-8 encoded byte length without allocating duplicate full strings
 * unnecessarily across both browser and Node.js runtimes.
 */
export function getUtf8ByteLength(text: string): number {
  if (!text) return 0;
  if (utf8Encoder) {
    return utf8Encoder.encode(text).byteLength;
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.byteLength(text, 'utf8');
  }

  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Neutralizes spreadsheet formula injection triggers (`=`, `+`, `-`, `@`, `\t`, `\r`),
 * including triggers preceded by ASCII whitespace, newlines, or Unicode/zero-width
 * whitespace characters, by prefixing untrusted text cells with `'`.
 * Preserves exact bare negative decimal numbers (e.g. `-42.50`) and avoids
 * double-sanitization on repeat calls.
 * Database source records remain untouched; only exported CSV cells are neutralized.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  const str = String(value);
  if (!str) return '';

  // Avoid double-sanitizing cells that are already explicitly text-prefixed
  if (str.startsWith("'")) {
    return str;
  }

  if (SAFE_NEGATIVE_NUMBER_REGEX.test(str)) {
    return str;
  }

  const trimmedStart = str.replace(LEADING_WHITESPACE_OR_ZERO_WIDTH_REGEX, '');
  if (
    DANGEROUS_CSV_PREFIX_REGEX.test(str) ||
    (trimmedStart.length > 0 && DANGEROUS_CSV_PREFIX_REGEX.test(trimmedStart))
  ) {
    return `'${str}`;
  }

  return str;
}

export function escapeCsvCell(
  value: unknown,
  options?: { sanitize?: boolean }
): string {
  const shouldSanitize = options?.sanitize !== false;
  const text = shouldSanitize
    ? sanitizeCsvCell(value)
    : value === null || value === undefined
      ? ''
      : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function formatCsvHeader(header: string): string {
  const clean = header === null || header === undefined ? '' : sanitizeCsvCell(String(header));
  if (/[",\n\r]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

/**
 * Builds an RFC-4180 quoted, spreadsheet-safe CSV string where headers are sanitized
 * and all data cells pass exactly once through formula-injection neutralization.
 */
export function buildCsvDocument(
  headers: readonly string[],
  rows: readonly (readonly unknown[])[]
): string {
  const headerLine = headers.map(formatCsvHeader).join(',');
  const dataLines = rows.map((row) =>
    row.map((cell) => escapeCsvCell(cell, { sanitize: true })).join(',')
  );
  return [headerLine, ...dataLines].join('\n');
}

/**
 * Parses an RFC-4180 CSV text string into a 2D array of string cells.
 * Strips UTF-8 BOM, handles CRLF and LF newlines, escaped quotes (""),
 * and embedded commas/newlines within quoted fields.
 */
export function scanRfc4180CsvMatrix(
  rawText: string,
  options?: { maxBytes?: number }
): { rows: string[][]; error?: string } {
  const raw = String(rawText || '');
  const clean = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (!clean.trim()) {
    return {
      rows: [],
      error: 'CSV input is empty. Provide a header row and data rows.',
    };
  }

  const maxBytes = options?.maxBytes ?? MAX_CSV_BYTES;
  if (clean.length > maxBytes || getUtf8ByteLength(clean) > maxBytes) {
    return {
      rows: [],
      error: `CSV payload exceeds the ${Math.round(maxBytes / 1024)} KB maximum size limit.`,
    };
  }

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let atFieldStart = true;
  let expectingDelimiter = false;
  let currentRowLine = 1;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
          expectingDelimiter = true;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (expectingDelimiter) {
      if (ch === ' ' || ch === '\t') {
        continue;
      }
      if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
        atFieldStart = true;
        expectingDelimiter = false;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && clean[i + 1] === '\n') i++;
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        atFieldStart = true;
        expectingDelimiter = false;
        currentRowLine++;
        continue;
      }
      return {
        rows: [],
        error: `Malformed CSV: unexpected character "${ch}" after closing quote near row ${currentRowLine}.`,
      };
    }

    if (ch === '"') {
      if (atFieldStart && currentField.trim() === '') {
        currentField = '';
        inQuotes = true;
        atFieldStart = false;
        continue;
      }
      return {
        rows: [],
        error: `Malformed CSV: unescaped quote inside unquoted field near row ${currentRowLine}.`,
      };
    }

    if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
      atFieldStart = true;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
      atFieldStart = true;
      currentRowLine++;
      continue;
    }

    currentField += ch;
    atFieldStart = false;
  }

  if (inQuotes) {
    return {
      rows: [],
      error: `Malformed CSV: unterminated quoted field near row ${currentRowLine}.`,
    };
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      rows.push(currentRow);
    }
  }

  return { rows };
}
