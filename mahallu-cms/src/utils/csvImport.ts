/*
 * Pure helpers behind the import dialogs (components/BulkImportCsv.tsx and components/ExcelImport.tsx): reading a
 * file's cells into rows, sending them in batches, and turning a refused import's response into lines a person can
 * act on. Reading the Excel file itself is in excelFile.ts.
 *
 * No React, no imports of its own, so it can be tested directly with `node --test`.
 */

export interface ColumnSpec {
  key: string;
  label: string;
  required?: boolean;
  /**
   * Cleans a non-empty cell, or refuses it with a message that names what is wrong. A refused cell fails
   * its row before anything is sent.
   */
  normalize?: (value: string) => { value: string } | { error: string };
  /* ---- For the Excel template (excelFile.ts) ---- */
  /** Offered as a dropdown. */
  choices?: string[];
  /** The dropdown only suggests: any other text may be typed. */
  freeText?: boolean;
  hint?: string;
  example?: string;
  /** Read when a file has the column, but left out of the template. */
  notInTemplate?: boolean;
}

/** The most rows one request may carry (the API enforces the same limit). */
export const MAX_IMPORT_ROWS = 500;

/** The most rows one Excel file may carry. They are sent in batches (importInBatches). */
export const MAX_FILE_ROWS = 5000;

/** How many of the server's row errors the dialog lists before summarising the rest as "+N more". */
export const MAX_ROW_ERRORS_SHOWN = 10;

/** Minimal CSV line parser — handles quoted fields with commas. */
export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export interface ParseResult {
  rows: Record<string, string>[];
  errors: string[];
  /** The spreadsheet row each entry of `rows` came from. */
  rowNumbers: number[];
  /** Header cells that match no column: their values are not imported. */
  unknownColumns: string[];
}

/** A file's cells, before the columns are applied. */
export interface Sheet {
  header: string[];
  /** `row` is the number the spreadsheet shows beside the record (the header is row 1). */
  records: { row: number; cells: string[] }[];
}

/** Rows are numbered the way a spreadsheet shows them: the header is row 1, the first record row 2. */
export function parseCsv(text: string, columns: ColumnSpec[], maxRows: number = MAX_IMPORT_ROWS): ParseResult {
  const [header, ...lines] = text.split(/\r?\n/).filter((l) => l.trim()).map(parseCsvLine);
  return parseSheet({ header: header ?? [], records: lines.map((cells, i) => ({ row: i + 2, cells })) }, columns, maxRows);
}

/** "House Name (Malayalam) *" -> "housenamemalayalam" */
const headerKey = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Applies the columns to a file's cells. A header cell may hold a column's key or its label. */
export function parseSheet({ header, records }: Sheet, columns: ColumnSpec[], maxRows: number): ParseResult {
  const failed = (error: string): ParseResult => ({ rows: [], errors: [error], rowNumbers: [], unknownColumns: [] });
  if (records.length === 0) return failed('File needs a header row and at least one data row');

  const headerKeys = header.map(headerKey);
  const indexOf = new Map(
    columns.map((c) => {
      const byKey = headerKeys.indexOf(headerKey(c.key));
      return [c.key, byKey >= 0 ? byKey : headerKeys.indexOf(headerKey(c.label))];
    })
  );

  // Check required columns
  const missingColumns = columns.filter((c) => c.required && indexOf.get(c.key) === -1);
  if (missingColumns.length > 0) {
    return failed(`Missing required columns: ${missingColumns.map((c) => c.label).join(', ')}`);
  }

  const known = new Set(indexOf.values());
  const unknownColumns = header.filter((text, i) => text.trim() && !known.has(i));
  const rows: Record<string, string>[] = [];
  const rowNumbers: number[] = [];
  const errors: string[] = [];

  records.forEach(({ row: rowNumber, cells }) => {
    const row: Record<string, string> = {};
    const cellErrors: string[] = [];
    let hasData = false;

    columns.forEach((col) => {
      const idx = indexOf.get(col.key) ?? -1;
      const value = idx >= 0 ? cells[idx] : '';
      if (value) {
        hasData = true;
        const cleaned = col.normalize ? col.normalize(value) : { value };
        if ('error' in cleaned) cellErrors.push(cleaned.error);
        else row[col.key] = cleaned.value;
      }
    });

    if (!hasData) {
      errors.push(`Row ${rowNumber}: is empty`);
      return;
    }

    if (cellErrors.length > 0) {
      errors.push(`Row ${rowNumber}: ${cellErrors.join(' ')}`);
      return;
    }

    // Check required fields
    const missingRequired = columns.filter((c) => c.required && !row[c.key]);
    if (missingRequired.length > 0) {
      errors.push(
        `Row ${rowNumber}: missing required field(s) ${missingRequired.map((c) => c.label).join(', ')}`
      );
      return;
    }

    rows.push(row);
    rowNumbers.push(rowNumber);
  });

  if (rows.length > maxRows) {
    errors.push(`Maximum ${maxRows} rows per import (found ${rows.length})`);
  }

  return { rows, errors, rowNumbers, unknownColumns };
}

/* ---- Column kinds for the Excel template ------------------------------------------------------------------ */

export interface Choice {
  value: string;
  label: string;
}

/**
 * A dropdown column. The label or the stored value is accepted, in any case. With `freeTextMax` any other text up to
 * that length is accepted too; without it, only the listed values are.
 */
export const choiceColumn = (label: string, choices: Choice[], freeTextMax = 0): Omit<ColumnSpec, 'key'> => ({
  label,
  choices: choices.map((c) => c.label),
  freeText: freeTextMax > 0,
  normalize: (raw) => {
    const text = raw.trim();
    const match = choices.find((c) => [c.label, c.value].some((v) => v.toLowerCase() === text.toLowerCase()));
    if (match) return { value: match.value };
    if (freeTextMax > 0) return textColumn(label, freeTextMax).normalize!(text);
    return { error: `${label} "${text}" is not in the list. Choose one from the dropdown.` };
  },
});

export const yesNoColumn = (label: string): Omit<ColumnSpec, 'key'> =>
  choiceColumn(label, [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]);

/** A text column with the length limit the form has. */
export const textColumn = (label: string, max: number): Omit<ColumnSpec, 'key'> => ({
  label,
  normalize: (raw) =>
    raw.length > max ? { error: `${label} must be ${max} characters or less.` } : { value: raw },
});

/* ---- What the server says when it refuses an import ------------------------------------------------------
 * A refused import answers 400 with `{ message, errors: [{ row, message }] }`, where `row` counts the submitted
 * records from 1. Nothing is saved when any row is refused. */

export interface RowError {
  row: number;
  message: string;
}

/** Longest server sentence shown. */
const MAX_MESSAGE_LENGTH = 160;

/**
 * A server sentence that is safe to put in front of a person: short, plain text, no developer vocabulary or
 * object/stack syntax. This is the same rule as `safeApiMessage` in utils/errors.ts, plus one stricter check:
 * control characters (newlines, tabs) are refused too, so a message stays on one line of the dialog's list.
 * The rule is repeated here (not imported) so this file stays free of imports; tests/csvImport.test.ts compares
 * the two on a shared set of messages, so they cannot drift apart unnoticed.
 */
const isShowable = (message: unknown): message is string => {
  if (typeof message !== 'string') return false;
  const text = message.trim();
  if (text.length === 0 || text.length > MAX_MESSAGE_LENGTH) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) return false;
  return !/(cast to|objectid|validationerror|econnrefused|enotfound|mongo|prisma|undefined|null|\bat\s+\w+\.\w+|[{}[\]<>]|https?:\/\/|\bError:)/i.test(
    text
  );
};

/**
 * The usable `{ row, message }` entries of a failed import's response, in row order. An entry is skipped when
 * it is not an object, its `row` is not a whole number from 1 to the import limit, or its message is missing
 * or not fit to show. Anything else in the payload (a missing or non-array `errors`, a different shape) yields
 * an empty list.
 */
export function extractRowErrors(error: unknown): RowError[] {
  const list = (error as { response?: { data?: { errors?: unknown } } } | null | undefined)?.response?.data?.errors;
  if (!Array.isArray(list)) return [];

  const usable: RowError[] = [];
  for (const entry of list) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { row, message } = entry as { row?: unknown; message?: unknown };
    if (typeof row !== 'number' || !Number.isInteger(row) || row < 1 || row > MAX_IMPORT_ROWS) continue;
    if (!isShowable(message)) continue;
    usable.push({ row, message: message.trim() });
  }
  return usable.sort((a, b) => a.row - b.row);
}

/** "Row 3: Please enter the house name." The server counts records from 1; our own messages count the header as row 1. */
export const formatRowError = ({ row, message }: RowError): string => `Row ${row + 1}: ${message}`;

/**
 * Lines for the dialog: up to `max` row errors, then "+N more" when there are further ones. Empty when the
 * response carries no usable row errors, so the caller can fall back to its general message.
 */
export function formatServerRowErrors(error: unknown, max: number = MAX_ROW_ERRORS_SHOWN): string[] {
  const rows = extractRowErrors(error);
  if (rows.length === 0) return [];
  const limit = Math.max(0, Math.floor(max));
  const lines = rows.slice(0, limit).map(formatRowError);
  const rest = rows.length - lines.length;
  return rest > 0 ? [...lines, `+${rest} more`] : lines;
}

/* ---- Sending a file larger than one request ------------------------------------------------------------- */

/** Small enough that a batch full of family heads (each gets a sign-in) is answered well before a timeout. */
export const IMPORT_BATCH_SIZE = 100;

export interface SendResult {
  imported: number;
  signInsFailed?: number;
}
export type SendRows = (rows: Record<string, string>[], options: { dryRun: boolean }) => Promise<SendResult>;

/** Saving stopped part-way: the first `saved` rows are in, the rest are not. */
export class PartialImportError extends Error {
  saved: number;
  constructor(saved: number) {
    super(`Import stopped after ${saved} rows`);
    this.saved = saved;
  }
}

/**
 * Has the server check every row first, and saves only when it accepts them all, so a mistake near the end of the
 * file does not leave half of it saved. Row errors come back counted over the whole file, from 1.
 */
export async function importInBatches(
  rows: Record<string, string>[],
  send: SendRows,
  onProgress: (saved: number) => void = () => undefined
): Promise<Required<SendResult> & { rowErrors: RowError[] }> {
  const starts = Array.from({ length: Math.ceil(rows.length / IMPORT_BATCH_SIZE) }, (_, i) => i * IMPORT_BATCH_SIZE);
  const batch = (start: number) => rows.slice(start, start + IMPORT_BATCH_SIZE);

  const rowErrors: RowError[] = [];
  for (const start of starts) {
    try {
      await send(batch(start), { dryRun: true });
    } catch (error) {
      const found = extractRowErrors(error);
      if (found.length === 0) throw error;
      rowErrors.push(...found.map(({ row, message }) => ({ row: row + start, message })));
    }
  }
  if (rowErrors.length > 0) return { imported: 0, signInsFailed: 0, rowErrors };

  let imported = 0;
  let signInsFailed = 0;
  for (const start of starts) {
    try {
      const result = await send(batch(start), { dryRun: false });
      imported += result.imported;
      signInsFailed += result.signInsFailed ?? 0;
    } catch (error) {
      if (imported === 0) throw error;
      throw new PartialImportError(imported);
    }
    onProgress(imported);
  }
  return { imported, signInsFailed, rowErrors: [] };
}
