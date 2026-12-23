export const ARRAY_FIELD_TYPES = [
  'button_group',
  'file_upload',
  'multiselect',
  'dropdown_multi'
];

export const FILE_FIELD_TYPES = ['file_upload', 'signature', 'audio_recording'];

export function isSelectionField(servar?: any): boolean {
  return Boolean(
    servar &&
      ARRAY_FIELD_TYPES.includes(servar.type) &&
      !FILE_FIELD_TYPES.includes(servar.type)
  );
}

function isEmptySelection(val: unknown): boolean {
  return val === '' || val === null || val === undefined;
}

export function toSelection(val: any): any {
  return typeof val === 'number' || typeof val === 'boolean'
    ? String(val)
    : val;
}

function allowsMultipleSelections(servar: any): boolean {
  if (servar.type === 'button_group') return Boolean(servar.metadata?.multiple);
  if (servar.type === 'dropdown_multi') return Number(servar.max_length) !== 1;
  return true;
}

function getKnownOptions(servar: any): Set<string> {
  const metadata = servar.metadata ?? {};
  const options = Array.isArray(metadata.options) ? metadata.options : [];
  const repeatOptions = Array.isArray(metadata.repeat_options)
    ? metadata.repeat_options.filter(Boolean).flat()
    : [];
  return new Set(
    [...options, ...repeatOptions].map((option: any) =>
      option && typeof option === 'object' ? option.value : option
    )
  );
}

function splitSelections(servar: any, val: string): string[] {
  if (!val.includes(',') || !allowsMultipleSelections(servar)) return [val];

  const knownOptions = getKnownOptions(servar);
  if (knownOptions.has(val)) return [val];

  const parts = val.split(',').map((part) => part.trim());
  return parts.every((part) => knownOptions.has(part)) ? parts : [val];
}

export function toSelectionList(servar: any, val: any): any[] {
  if (Array.isArray(val))
    return val
      .filter((entry) => entry !== null && entry !== undefined)
      .map(toSelection);
  if (isEmptySelection(val)) return [];
  if (typeof val === 'string') return splitSelections(servar, val);
  return [toSelection(val)];
}

export function toSelectionFieldValue(servar: any, val: any): any[] {
  if (!servar.repeated) return toSelectionList(servar, val);
  if (Array.isArray(val)) return val.map((row) => toSelectionList(servar, row));
  return isEmptySelection(val) ? [] : [toSelectionList(servar, val)];
}
