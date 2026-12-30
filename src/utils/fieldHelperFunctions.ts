import type { IconEmbedData } from '../elements/components/icons/iconGlyph';
import { findCountryByID } from '../elements/components/data/countries';
import { formatDateString } from '../elements/fields/DateSelectorField/utils';
import { LINK_TOKEN_PARAM } from './accessLink';
import { featheryWindow } from './browser';
import Field from './entities/Field';
import FeatheryClient from './featheryClient';
import { getVisibleElements } from './hideAndRepeats';
import { toBase64 } from './image';
import { fieldValues } from './init';
import { isObjectEmpty } from './primitives';
import { registerOptionLabels } from './optionLabels';
import { isAsciiTextField, normalizeAsciiValue } from './ascii';

export const ARRAY_FIELD_TYPES = [
  'button_group',
  'file_upload',
  'multiselect',
  'dropdown_multi'
];

//
// The issue is that the form designer could assign a field id that collides with a
// javascript reserved word. They will get a validation error should they try to use
// it in a rule. However, even if they do not use it in a rule, the runtime injects
// that field and this causes an exception at runtime due to the reserved word being
// used. So to keep things robust we need to avoid injecting fields with reserved word
// ids/keys.
//
function isRuntimeReservedWord(str: string) {
  // these are allowed
  const browserGlobals = [
    'atob',
    'Blob',
    'btoa',
    'clearInterval',
    'clearTimeout',
    'document',
    'fetch',
    'File',
    'FileList',
    'FileReader',
    'Intl',
    'location',
    'Navigator',
    'setInterval',
    'setTimeout',
    'TextDecoder',
    'TextEncoder',
    'URL',
    'URLSearchParams',
    'window'
  ];
  const otherGlobals = ['feathery', 'console'];
  return browserGlobals.includes(str) || otherGlobals.includes(str);
}

function _transformSignatureVal(value: any) {
  return value !== null && (value instanceof File || value instanceof Promise)
    ? Promise.resolve(value).then((file) => toBase64(file))
    : Promise.resolve('');
}

function _transformUrlVal(value: any) {
  return value ? value.replaceAll(' ', '%20') : value;
}

// Helper function to check if a string is a Javascript reserved word
function isJsReservedWord(str: string) {
  const reservedWords = [
    'abstract',
    'await',
    'boolean',
    'break',
    'byte',
    'case',
    'catch',
    'char',
    'class',
    'const',
    'continue',
    'debugger',
    'default',
    'delete',
    'do',
    'double',
    'else',
    'enum',
    'export',
    'extends',
    'false',
    'final',
    'finally',
    'float',
    'for',
    'function',
    'goto',
    'if',
    'implements',
    'import',
    'in',
    'instanceof',
    'int',
    'interface',
    'let',
    'long',
    'native',
    'new',
    'null',
    'package',
    'private',
    'protected',
    'public',
    'return',
    'short',
    'static',
    'super',
    'switch',
    'synchronized',
    'this',
    'throw',
    'throws',
    'transient',
    'true',
    'try',
    'typeof',
    'var',
    'void',
    'volatile',
    'while',
    'with',
    'yield'
  ];

  return reservedWords.includes(str);
}

export function isValidFieldIdentifier(str: string) {
  // Regular expression to match (approximately) all valid Unicode identifiers
  // The most complete regex is here: https://stackoverflow.com/a/2008444 but seems
  // impractical to use in this case

  // @ts-ignore
  const identifierRegex = /^[_$a-zA-Z\xA0-\uFFFF][_$a-zA-Z0-9\xA0-\uFFFF]*$/u;

  // Check if the string matches the regex and is not a reserved word
  return (
    identifierRegex.test(str) &&
    !isRuntimeReservedWord(str) &&
    !isJsReservedWord(str)
  );
}

export function getDefaultFieldValue(field: any, asciiOnly = false) {
  const value = getRawDefaultFieldValue(field);
  return asciiOnly && isAsciiTextField(field.servar.type)
    ? normalizeAsciiValue(value)
    : value;
}

function getRawDefaultFieldValue(field: any) {
  const servar = field.servar;
  const meta = servar.metadata;
  if (meta.default_value) {
    if (
      ['multiselect', 'dropdown_multi', 'button_group'].includes(servar.type)
    ) {
      // For button_group single selection, wrap in array since it's an ARRAY_FIELD_TYPE
      if (servar.type === 'button_group' && !meta.multiple) {
        return [meta.default_value];
      }
      // For multi-select fields, split comma-separated values into array
      const values = meta.default_value
        .split(',')
        .map((val: string) => val.trim());
      // A dropdown_multi capped at 1 renders as a single-select (see
      // DropdownMultiField), so its default can only be one entry.
      if (servar.type === 'dropdown_multi' && Number(servar.max_length) === 1)
        return values.slice(0, 1);
      return values;
    }
    return meta.default_value;
  }
  if (servar.type === 'date_selector' && meta.default_date_today)
    return formatDateString(new Date(), meta);

  const matrixVal: Record<string, any> = {};
  let country: string;
  switch (servar.type) {
    case 'checkbox':
      // eslint-disable-next-line camelcase
      return !!meta.always_checked || !!meta.default_checked;
    case 'hex_color':
      return 'FFFFFFFF';
    case 'rating':
      return 0;
    case 'slider':
      return servar.min_length ?? 0;
    case 'select':
    case 'signature':
    case 'file_upload':
    case 'audio_recording':
      return null;
    case 'dropdown_multi':
    case 'button_group':
    case 'multiselect':
      return [];
    case 'gmap_state':
      return meta.default_state ?? '';
    case 'gmap_country':
      country = meta.default_country;
      if (!country) return '';
      if (meta.store_abbreviation) return country;
      else return findCountryByID(country)?.countryName ?? '';
    case 'matrix':
      (meta.questions as any[])
        .filter((question) => question.default_value)
        .forEach((question) => {
          const val = question.default_value;
          matrixVal[question.id] = meta.multiple
            ? val.split(',').map((v: string) => v.trim())
            : [val];
        });
      return matrixVal;
    default:
      return '';
  }
}

// Field types whose value is a file rather than something renderable as text.
// All three share the multipart submit path, the indexed filePathMap and the
// same repeat semantics, so this is the one list; do not inline a copy.
export const FILE_FIELD_TYPES = ['file_upload', 'signature', 'audio_recording'];

// Only a *repeated* file field has meaningful holes. It holds one file per
// repeat row, so an empty row has to keep its index to stay lined up with the
// other fields in the same repeat container. A non-repeated multi-file field
// is just a list of files whose positions mean nothing, so compacting it is
// correct and it must not send repeat indices.
export function isRepeatedFileField(servar?: any) {
  return Boolean(servar?.repeated && FILE_FIELD_TYPES.includes(servar.type));
}

// Repeated values render '' rather than 'null' for a cleared row, but a file
// row has no text to render and needs its hole left alone.
export function normalizeRepeatArrayValue(value: any[], servar?: any) {
  // An unknown key is on no step of this form, so nothing renders it and it
  // needs no display normalization. Leaving it alone is also the safer default
  // of the two: rewriting a file hole to '' loses the row's index, while
  // 'null' in a field nobody draws costs nothing.
  if (!servar || isRepeatedFileField(servar)) return value;
  return value.map((item) => (item === null ? '' : item));
}

// Drops cleared entries from a repeated value before submit. A repeated file
// field keeps its holes so the repeat index survives to the wire. Every caller
// builds its servar from a step field, so an absent one is not the unknown-key
// case above — it compacts, which is the long-standing behavior.
export function stripEmptyRepeatEntries(value: any[], servar?: any) {
  if (isRepeatedFileField(servar)) return value;
  return value.filter((v) => ![null, undefined].includes(v));
}

export function getDefaultFormFieldValue(field: any, asciiOnly = false) {
  // Default value is null for file_upload, but value should always be an
  // array regardless if repeated or not
  if (field.servar.type === 'file_upload') return [];

  const val = getDefaultFieldValue(field, asciiOnly);
  return field.servar.repeated ? [val] : val;
}

export type OptionType =
  | string
  | {
      value: string;
      label?: string;
      image?: string;
      icon?: IconEmbedData | null;
    };
// TODO: remove string[] for backcompat
export type FieldOptions = Record<string, OptionType[] | null>;

export function updateStepFieldOptions(
  step: any,
  newOptions: FieldOptions,
  repeatIndex?: number
) {
  step.servar_fields.forEach((field: any) => {
    const servar = field.servar;
    if (servar.key in newOptions) {
      const options = newOptions[servar.key];
      if (repeatIndex === null || repeatIndex === undefined) {
        if (!options) return;
        servar.metadata.options = options.map((option) =>
          typeof option === 'object' ? option.value : option
        );
        servar.metadata.option_labels = options.map((option) =>
          typeof option === 'object' ? option.label ?? option.value : option
        );
        servar.metadata.option_images = options.map((option) =>
          typeof option === 'object' ? option.image ?? '' : ''
        );
        if (servar.type === 'button_group')
          servar.metadata.option_icons = options.map((option) =>
            typeof option === 'object' ? option.icon ?? null : null
          );
      } else {
        if (!servar.metadata.repeat_options)
          servar.metadata.repeat_options = [];
        if (!options) servar.metadata.repeat_options.splice(repeatIndex, 1);
        else {
          servar.metadata.repeat_options[repeatIndex] = options;
        }
      }
      // Options just changed, so the labels text variables resolve against have
      // to change with them. This is the single choke point for dynamic options
      // (Salesforce sync and the public setFieldOptions), which is why the
      // registry is keyed on options rather than on values.
      registerOptionLabels(servar, field.properties);
    }
  });
}

export type FieldStyles = Record<string, any>;

export function updateStepFieldStyles(
  step: any,
  fieldKey: string,
  newStyles: FieldStyles
) {
  step.servar_fields.forEach((field: any) => {
    const servar = field.servar;
    if (servar.key === fieldKey) Object.assign(field.styles, newStyles);
  });
}

export type FieldProperties = Record<string, any>;

export function updateStepFieldProperties(
  step: any,
  fieldKey: string,
  newProperties: Record<string, any>,
  onServar = false
) {
  step.servar_fields.forEach((field: any) => {
    const servar = field.servar;
    if (servar.key === fieldKey) {
      Object.assign(onServar ? servar : field.properties, newProperties);
    }
  });
}

/**
 *
 * @param {*} step
 * @param {*} visiblePositions
 * @param {boolean} forUser indicate whether the result of this function is
 * meant for the user, or Feathery's BE. Presently the only difference is
 * whether signature field values are base64 or a JS File obj
 * visible to user as determined by the hide if rules
 * @returns Formatted fields for the step
 */
export const formatStepFields = (
  step: any,
  visiblePositions: any,
  forUser: boolean
) => {
  const fields = visiblePositions
    ? getVisibleElements(step, visiblePositions, ['servar_fields']).map(
        ({ element }) => element
      )
    : step.servar_fields;

  const formattedFields: Record<
    string,
    {
      value: any;
      type: string;
      displayText: string;
      options?: any[];
      position: number[];
    }
  > = {};
  fields.forEach((field: any) => {
    const servar = field.servar;
    // Only use base64 for signature if these values will be presented to the user
    let value: any = fieldValues[servar.key];
    if (forUser && servar.type === 'signature') {
      value = servar.repeated
        ? value.map(_transformSignatureVal)
        : _transformSignatureVal(value);
    } else if (!forUser && servar.type === 'url') {
      value = servar.repeated
        ? value.map(_transformUrlVal)
        : _transformUrlVal(value);
    }
    formattedFields[servar.key] = {
      value,
      type: servar.type,
      displayText: servar.name,
      position: field.position
    };
    if (servar.metadata.options) {
      formattedFields[servar.key].options = servar.metadata.options.map(
        (option: string, index: number) => ({
          value: option,
          label: (servar.metadata.option_labels ?? [])[index]
        })
      );
    }
  });
  return formattedFields;
};

// Formats a step's fields the way a step submit shapes them (respecting
// saveHideIfFields and stripping empty repeat slots) so submitStep and
// server-side rule previews stay in lockstep.
export const shapeStepSubmissionFields = (
  step: any,
  visiblePositions: any,
  saveHideIfFields = false,
  servarByKey?: Map<string, any>,
  formattedFields?: Record<string, { type: string; value: any }>
): Array<{ key: string; type: string; value: any; servar: any }> => {
  const servars =
    servarByKey ??
    new Map<string, any>(
      (step?.servar_fields ?? []).map(({ servar }: any) => [servar.key, servar])
    );
  const formatted =
    formattedFields ??
    formatStepFields(step, saveHideIfFields ? null : visiblePositions, false);
  return Object.entries(formatted).map(([key, { type, value }]) => {
    const servar = servars.get(key);
    return {
      key,
      type,
      servar,
      value: Array.isArray(value)
        ? stripEmptyRepeatEntries(value, servar)
        : value
    };
  });
};

// The step's answers as a submit would save them, for a server rule that runs
// before they are saved. Files and cards only exist on the server once saved.
export const unsavedStepAnswers = (
  step: any,
  visiblePositions: any,
  saveHideIfFields = false,
  servarByKey?: Map<string, any>
): Record<string, any> =>
  Object.fromEntries(
    shapeStepSubmissionFields(
      step,
      visiblePositions,
      saveHideIfFields,
      servarByKey
    )
      .filter(
        ({ type, value }) =>
          value !== undefined &&
          type !== 'payment_method' &&
          !FILE_FIELD_TYPES.includes(type)
      )
      .map(({ key, value }) => [key, value])
  );

export const formatAllFormFields = (steps: any, forUser = false) => {
  let formattedFields = {};
  Object.values(steps).forEach((step) => {
    const stepFields = formatStepFields(step, null, forUser);
    formattedFields = { ...formattedFields, ...stepFields };
  });
  return formattedFields;
};

export const getAllFields = (
  fieldKeys: string[],
  hiddenFieldKeys: string[],
  formUuid: string
): Record<string, Field> => {
  const fields: Record<string, Field> = {};
  fieldKeys.forEach((key) => {
    fields[key] = new Field(key, formUuid);
  });
  hiddenFieldKeys.forEach((key) => {
    fields[key] = new Field(key, formUuid, true);
  });

  return fields;
};

/**
 * Retrieves the value of the servar from the provided values.
 * If the servar field is repeated, gets the indexed value.
 */
export function getFieldValue(field: any) {
  const { servar, repeat } = field;

  // Need to check if undefined, rather than !values[servar.key], because null can be a set value
  if (fieldValues[servar?.key] === undefined)
    return { value: getDefaultFieldValue(field) };

  const fieldValue = fieldValues[servar.key] as any;
  return repeat !== undefined
    ? {
        repeated: true,
        index: repeat,
        value: fieldValue[repeat] ?? getDefaultFieldValue(field),
        valueList: fieldValues[servar.key] as any[]
      }
    : {
        repeated: false,
        value: fieldValue
      };
}

// Selection fields store a list of selections, and the backend rejects a bare
// string on step saves. File fields share ARRAY_FIELD_TYPES but hold one file
// per repeat row, so they keep their own row model.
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

// The backend accepts only strings as selections
export function toSelection(val: any): any {
  return typeof val === 'number' || typeof val === 'boolean'
    ? String(val)
    : val;
}

function allowsMultipleSelections(servar: any): boolean {
  if (servar.type === 'button_group') return Boolean(servar.metadata?.multiple);
  // A dropdown_multi capped at 1 renders as a single-select (see
  // DropdownMultiField)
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

// 'CA, NY' is two selections only when the whole string is not an option and
// every part is one, since option text may itself contain commas
function splitSelections(servar: any, val: string): string[] {
  if (!val.includes(',') || !allowsMultipleSelections(servar)) return [val];

  const knownOptions = getKnownOptions(servar);
  if (knownOptions.has(val)) return [val];

  const parts = val.split(',').map((part) => part.trim());
  return parts.every((part) => knownOptions.has(part)) ? parts : [val];
}

// Rules commonly assign one option (`'No'`), which becomes `['No']`
export function toSelectionList(servar: any, val: any): any[] {
  // The backend rejects null entries, so they are dropped rather than sent
  if (Array.isArray(val))
    return val
      .filter((entry) => entry !== null && entry !== undefined)
      .map(toSelection);
  if (isEmptySelection(val)) return [];
  if (typeof val === 'string') return splitSelections(servar, val);
  return [toSelection(val)];
}

// A repeated selection field holds one selection list per row
export function toSelectionFieldValue(servar: any, val: any): any[] {
  if (!servar.repeated) return toSelectionList(servar, val);
  if (Array.isArray(val)) return val.map((row) => toSelectionList(servar, row));
  return isEmptySelection(val) ? [] : [toSelectionList(servar, val)];
}

export function castServarVal(
  servarType: string | undefined,
  val: any,
  repeated = false
): any {
  if (Array.isArray(val)) {
    if (ARRAY_FIELD_TYPES.includes(servarType ?? '')) return val;
    else return val.map((entry) => castServarVal(servarType, entry));
  }

  // If there is no type, we will treat it as a string
  if (servarType === undefined) return String(val);
  else if (ARRAY_FIELD_TYPES.includes(servarType) || repeated) return [val];

  let newVal;
  switch (servarType) {
    case 'currency':
    case 'integer_field':
    case 'rating':
    case 'slider':
      newVal = Number(val);
      break;
    case 'checkbox':
      newVal = !['False', 'false', false].includes(val);
      break;
    default:
      newVal = String(val);
      break;
  }

  return newVal;
}

export function castHiddenVal(hfType: string, val: any) {
  let newVal;
  switch (hfType) {
    case 'number_value':
      newVal = Number(val);
      break;
    case 'boolean_value':
      if (typeof val === 'boolean') newVal = val;
      else {
        const lowered = String(val).trim().toLowerCase();
        newVal = lowered === 'true' || lowered === 'yes' || lowered === '1';
      }
      break;
    default:
      newVal = String(val);
      break;
  }

  return newVal;
}

function getServarAttrMap(steps: any) {
  const servarKeyToTypeMap: Record<
    string,
    { type: string; repeated: boolean }
  > = {};
  if (steps) {
    Object.values(steps).forEach((step: any) => {
      step.servar_fields.forEach(({ servar }: any) => {
        servarKeyToTypeMap[servar.key] = {
          type: servar.type,
          repeated: servar.repeated
        };
      });
    });
  }
  return servarKeyToTypeMap;
}

export function saveInitialValuesAndUrlParams({
  updateFieldValues,
  client,
  saveUrlParams,
  initialValues,
  steps,
  hiddenFields
}: {
  updateFieldValues: any;
  client: FeatheryClient;
  saveUrlParams: boolean;
  initialValues: any;
  steps: any;
  hiddenFields: Record<string, string>;
}) {
  let rerenderRequired = false;
  // Submit initial values & URL params
  let valuesToSubmit: Record<string, any> = {};
  if (!isObjectEmpty(initialValues)) {
    rerenderRequired = true;
    const servarAttrMap = getServarAttrMap(steps);
    valuesToSubmit = { ...initialValues };
    Object.entries(valuesToSubmit).map(([key, val]) => {
      const attrs = servarAttrMap[key] ?? {};
      const hiddenFieldType = hiddenFields[key];
      valuesToSubmit[key] = hiddenFieldType
        ? castHiddenVal(hiddenFieldType, val)
        : castServarVal(attrs.type, val, attrs.repeated);
    });
  }
  const params = new URLSearchParams(featheryWindow().location.search);
  if (saveUrlParams) {
    params.forEach((value, key) => {
      // The access link token is a credential, not submitted data
      if (['_slug', LINK_TOKEN_PARAM].includes(key)) return;
      valuesToSubmit[key] = value;
    });
  }
  if (!isObjectEmpty(valuesToSubmit)) {
    updateFieldValues(valuesToSubmit, { rerender: rerenderRequired });
    client.submitCustom(valuesToSubmit, { override: false });
  }
}
