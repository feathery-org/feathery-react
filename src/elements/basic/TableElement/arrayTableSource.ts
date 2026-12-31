import { stringifyWithNull } from '../../../utils/primitives';
import { Column } from './types';

// Names the field so a form builder knows which one to go fix.
export const arraySourceError = (fieldKey: string) =>
  `${fieldKey || 'Table data'} must be an array of arrays`;

export type ParsedArrayValue = {
  rows: any[][];
  // A text-typed hidden field arrives as a JSON string, and the backend
  // rejects a non-string written back to one, so writes must match the shape
  // they were read in.
  wasString: boolean;
  error?: string;
};

export function parseArrayTableValue(
  raw: any,
  fieldKey = ''
): ParsedArrayValue {
  const wasString = typeof raw === 'string';

  // An unset field is an empty table, not a misconfigured one.
  if (raw === null || raw === undefined || raw === '') {
    return { rows: [], wasString };
  }

  let value = raw;
  if (wasString) {
    try {
      value = JSON.parse(raw);
    } catch {
      return { rows: [], wasString, error: arraySourceError(fieldKey) };
    }
  }

  if (!Array.isArray(value) || !value.every((row) => Array.isArray(row))) {
    return { rows: [], wasString, error: arraySourceError(fieldKey) };
  }

  return { rows: value, wasString };
}

// Cells render as text. Objects need JSON because they would otherwise
// stringify to '[object Object]'. A logic rule can still put in a value JSON
// cannot hold (a circular object, a BigInt inside an object), which must not
// throw during render.
export function castArrayCell(value: any): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return stringifyWithNull(value);
}

// A shallow copy of each row: enough to tell on a later render whether a
// logic rule changed the array in place (`value.forEach(r => r.push(x))`),
// without serializing the whole value on every render.
export type RowsSnapshot = { raw: any; rows: any[] | null };

export const snapshotRows = (raw: any): RowsSnapshot => ({
  raw,
  rows: Array.isArray(raw)
    ? raw.map((row) => (Array.isArray(row) ? [...row] : row))
    : null
});

// Compares cell references, not content: a string is immutable, so the value
// itself is enough; for an array, the same rows holding the same cells mean
// nothing was changed in place. (An object cell mutated in place is not seen;
// cells are expected to be plain values.)
export function matchesRowsSnapshot(snapshot: RowsSnapshot, raw: any) {
  if (snapshot.raw !== raw) return false;
  const before = snapshot.rows;
  if (!Array.isArray(raw) || !before) return true;
  if (before.length !== raw.length) return false;
  return raw.every((row, rowIndex) => {
    const prev = before[rowIndex];
    if (!Array.isArray(row) || !Array.isArray(prev)) return row === prev;
    return (
      row.length === prev.length &&
      row.every((cell, cellIndex) => cell === prev[cellIndex])
    );
  });
}

export const arrayColumnKey = (tableId: string, columnIndex: number) =>
  `__array_${tableId}_${columnIndex}`;

// The widest row sets the column count so extra cells are never dropped.
export const arrayColumnCount = (rows: any[][]) =>
  rows.reduce((max, row) => Math.max(max, row.length), 0);

// Short rows are padded out to the widest row for display. Storage is
// normalized to that same shape so the stored array matches what is rendered.
export const isRaggedRows = (rows: any[][]) => {
  const width = arrayColumnCount(rows);
  return rows.some((row) => row.length !== width);
};

// Pads only -- cell values keep their original types, the same way editing one
// cell leaves the others untouched.
export const normalizeRows = (rows: any[][]) => {
  const width = arrayColumnCount(rows);
  return rows.map((row) =>
    row.length === width ? row : [...row, ...Array(width - row.length).fill('')]
  );
};

export function deriveArrayColumns(tableId: string, rows: any[][]): Column[] {
  const [headerRow = []] = rows;
  return Array.from({ length: arrayColumnCount(rows) }, (_, index) => ({
    name: castArrayCell(headerRow[index]),
    field_id: '',
    field_type: '',
    field_key: arrayColumnKey(tableId, index)
  }));
}

export function deriveArrayFieldValues(
  columns: Column[],
  rows: any[][]
): Record<string, any[]> {
  const dataRows = rows.slice(1);
  const values: Record<string, any[]> = {};
  columns.forEach((column, index) => {
    values[column.field_key] = dataRows.map((row) => castArrayCell(row[index]));
  });
  return values;
}
