import { fieldValues } from '../../../utils/init';

export type ButtonGroupOption = {
  value: string;
  label: string;
  tooltip: string;
  image?: string;
  icon?: any;
  description?: string;
  tag?: string;
  disabled?: boolean;
};

type ResolveParams = {
  servar: any;
  properties?: Record<string, any>;
  repeatIndex: number | null;
  shouldSalesforceSync?: boolean;
  dynamicOptions?: { value: string; label: string }[];
  // The builder canvas has no field values, so it shows the static options
  editMode?: boolean;
};

const isEmpty = (val: unknown) =>
  val === null || val === undefined || String(val) === '';

// Objects can't be an option value; String() would render "[object Object]"
const isPrimitive = (val: unknown): val is string | number | boolean =>
  ['string', 'number', 'boolean'].includes(typeof val);

/**
 * Reads the values of the field configured as the option source. A repeated
 * field or array-valued hidden field gives one option per entry; nested arrays
 * (a repeated multi-select) are flattened. Empty and duplicate values are
 * dropped, keeping the first label seen for a value.
 */
export function getSourceOptions(
  properties: Record<string, any> = {}
): ButtonGroupOption[] | null {
  const valueKey = properties.options_source_field_key;
  if (!valueKey) return null;

  const toList = (val: unknown): unknown[] =>
    Array.isArray(val) ? val : isEmpty(val) ? [] : [val];
  const values = toList(fieldValues[valueKey]);
  const labelKey = properties.options_source_label_field_key;
  const labels = labelKey ? toList(fieldValues[labelKey]) : [];

  const seen = new Set<string>();
  const options: ButtonGroupOption[] = [];
  values.forEach((entry, index) => {
    const nested = Array.isArray(entry);
    const entries = nested ? entry : [entry];
    const labelEntry = labels[index];
    entries.forEach((raw, innerIndex) => {
      if (!isPrimitive(raw) || isEmpty(raw)) return;
      const value = String(raw);
      if (seen.has(value)) return;
      seen.add(value);
      // A nested row of values takes its labels from the matching nested row;
      // a single label can't name each value in a row, so they show as is
      const label = nested
        ? Array.isArray(labelEntry)
          ? labelEntry[innerIndex]
          : undefined
        : labelEntry;
      options.push({
        value,
        label: isPrimitive(label) && !isEmpty(label) ? String(label) : value,
        tooltip: ''
      });
    });
  });
  return options;
}

/**
 * True when the options come from a field that currently holds no values, so
 * there is nothing to choose. Validation skips such a field even if required,
 * as it does a state field whose country has no states. Salesforce and
 * per-row (setFieldOptions) options take precedence over the source field
 * when rendering, so the field isn't optionless while either applies.
 */
export function buttonGroupHasNoSourceOptions(
  element: any,
  repeat?: number | null
): boolean {
  const servar = element?.servar;
  if (servar?.type !== 'button_group') return false;
  const meta = servar.metadata ?? {};
  if (meta.salesforce_sync) return false;
  if (
    repeat !== undefined &&
    repeat !== null &&
    meta.repeat_options?.[repeat] !== undefined
  )
    return false;
  const sourceOptions = getSourceOptions(element.properties);
  return !!sourceOptions && sourceOptions.length === 0;
}

export type ResolvedButtonGroupOptions = {
  options: ButtonGroupOption[];
  // Read from the source field. Such options don't line up with the static
  // option images and icons, and an empty list means the field has no values.
  fromSource: boolean;
};

export function resolveButtonGroupOptions({
  servar,
  properties = {},
  repeatIndex,
  shouldSalesforceSync = false,
  dynamicOptions = [],
  editMode = false
}: ResolveParams): ResolvedButtonGroupOptions {
  const meta = servar.metadata ?? {};
  if (shouldSalesforceSync) {
    return {
      options: dynamicOptions.map((option) => ({
        value: option.value,
        label: option.label,
        tooltip: ''
      })),
      fromSource: false
    };
  }

  if (
    repeatIndex !== null &&
    meta.repeat_options !== undefined &&
    meta.repeat_options[repeatIndex] !== undefined
  ) {
    return {
      options: meta.repeat_options[repeatIndex].map((option: any) =>
        typeof option === 'object' && option !== null
          ? {
              ...option,
              label: option.label ?? option.value,
              tooltip: option.tooltip ?? ''
            }
          : { value: option, label: option, tooltip: '' }
      ),
      fromSource: false
    };
  }

  const sourceOptions = editMode ? null : getSourceOptions(properties);
  if (sourceOptions) return { options: sourceOptions, fromSource: true };

  const labels = meta.option_labels;
  const tooltips = meta.option_tooltips;
  const descriptions = meta.option_descriptions;
  const tags = meta.option_tags;
  const disabled = meta.option_disabled;
  const options = (meta.options ?? []).map((opt: any, index: number) => ({
    value: opt,
    label: labels && labels[index] ? labels[index] : opt,
    tooltip: tooltips && tooltips[index] ? tooltips[index] : '',
    description: descriptions?.[index] || undefined,
    tag: tags?.[index] || undefined,
    disabled: !!disabled?.[index]
  }));
  return { options, fromSource: false };
}

// Built with RegExp, as the tsconfig's es5 target rejects the u flag in a
// literal. Matches a letter or digit in any script.
const NAME_CHAR = new RegExp('[\\p{L}\\p{N}]', 'u');
const NON_NAME_CHARS = new RegExp('[^\\p{L}\\p{N}]', 'gu');
// A first letter or digit together with any combining marks on it
const LEADING_GRAPHEME = new RegExp('[\\p{L}\\p{N}]\\p{M}*', 'u');
// Generational suffixes that aren't a surname, e.g. "Jr."
const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);

const firstGrapheme = (word: string) => word.match(LEADING_GRAPHEME)?.[0] ?? '';

/**
 * Up to two initials from a display label: its first and last name-like
 * words, e.g. "Tim Barr" -> "TB" and "John Smith Jr." -> "JS". Works in any
 * script; returns '' when the label has no letters or digits (e.g. an emoji).
 */
export function getInitials(label: unknown): string {
  const words = String(label ?? '')
    .trim()
    .split(/\s+/)
    .filter((word) => NAME_CHAR.test(word));
  const names = words.filter(
    (word, index) =>
      index === 0 ||
      !NAME_SUFFIXES.has(word.replace(NON_NAME_CHARS, '').toLowerCase())
  );
  if (!names.length) return '';
  const first = firstGrapheme(names[0]);
  const last = names.length > 1 ? firstGrapheme(names[names.length - 1]) : '';
  return (first + last).toLocaleUpperCase();
}

/**
 * Keys of the fields button groups on a step read their options and labels
 * from, so typing in one re-renders the group on the same step
 */
export function getButtonGroupSourceFieldReferences(step: any): Set<string> {
  const keys = new Set<string>();
  (step?.servar_fields ?? []).forEach((field: any) => {
    if (field?.servar?.type !== 'button_group') return;
    const props = field.properties ?? {};
    [
      props.options_source_field_key,
      props.options_source_label_field_key
    ].forEach((key) => {
      if (typeof key === 'string' && key) keys.add(key);
    });
  });
  return keys;
}
