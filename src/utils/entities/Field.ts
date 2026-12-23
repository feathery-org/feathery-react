import {
  defaultClient,
  FeatheryFieldTypes,
  fieldValues,
  findSelectionServars,
  normalizeKnownAsciiValues
} from '../init';
import debounce from 'lodash.debounce';
import { realignFilePathMap, rerenderAllForms } from '../formHelperFunctions';
import {
  FieldStyles,
  getDefaultFormFieldValue,
  isRepeatedFileField,
  isSelectionField,
  OptionType,
  toSelection,
  toSelectionFieldValue,
  toSelectionList
} from '../fieldHelperFunctions';
import {
  evalComparisonRule,
  OPERATOR_CODE,
  ResolvedComparisonRule
} from '../logic';
import { dataURLToFile, isBase64Image } from '../image';
import internalState from '../internalState';
import { getStepFieldElements } from '../hideAndRepeats';
import { markFieldsSetByLogic } from '../fieldValueSources';

/**
 * Represents a field in a form.  Part of the SDK coding model.
 * For repeating fields, value is an array.
 *
 * myField.value is the raw value of the field and will either be a single value or an array
 * This enables the following sorts of syntax in rules:
 * myField.value = 'blaa' if it is not repeating
 * myField.value[0] = 'blaa' if it is repeating
 * myField.equals('something')    (non-repeating or repeating)
 * myField.value[0] === 'something'    (repeating)
 * myField.value === ['something','another']    (repeating - all fields)
 *
 * NOTE: I tried to make this a subclass of Array<Field> but that didn't work out.  Extending
 * the builtin array type requires native true ES6 syntax and with webpack it seems to be
 * not supported.  It would have been a much cleaner implementation and cleaner and simpler syntax
 * for working with repeats.
 * The syntax above is a bit more verbose but will have to do for now.
 * SEE: https://stackoverflow.com/questions/35128241/extreme-es6-array-extension-weirdness-it-reverts-to-regular-array-with-webpack
 */

export default class Field {
  _fieldKey = '';
  _formUuid = '';
  _hiddenField = false;
  _sourceField: any = null;

  constructor(fieldKey: string, formUuid: string, hiddenField = false) {
    this._fieldKey = fieldKey;
    this._formUuid = formUuid;
    this._hiddenField = hiddenField;
  }

  get id(): string {
    return this._fieldKey;
  }

  _runFieldUpdate() {
    // The Field API is how logic rules and host code write values
    markFieldsSetByLogic([this._fieldKey]);
    debouncedFormRerender();
    const source = internalState[this._formUuid]?.steps
      ? this._getSourceField()
      : null;
    const formClient: any = internalState[this._formUuid]?.client;
    const client =
      typeof formClient?.submitCustom === 'function'
        ? formClient
        : defaultClient;
    return client.submitCustom(
      { [this._fieldKey]: fieldValues[this._fieldKey] },
      {
        repeatedFileKeys: isRepeatedFileField(source?.servar)
          ? [this._fieldKey]
          : []
      }
    );
  }

  clear() {
    let newVal = null;
    if (!this._hiddenField) {
      const field = this._getSourceField();
      newVal = getDefaultFormFieldValue(field);
    }
    fieldValues[this._fieldKey] = parseUserVal(
      newVal,
      this._fieldKey,
      internalState[this._formUuid]?.client.formKey
    );
    this._runFieldUpdate();
  }

  // raw field value
  get value(): FeatheryFieldTypes {
    // need to track changes via a proxy to any field value that is an Object or Array
    const fieldVal = fieldValues[this._fieldKey];
    if (
      fieldVal !== null &&
      fieldVal instanceof Object &&
      !(fieldVal instanceof Promise)
    )
      return new Proxy(fieldVal as object, {
        set: (target: any, property: any, value) => {
          // A row of a repeated selection field holds its own selection
          // list, and an entry of a single list is one selection
          const selectionServar = isArrayIndex(property)
            ? this._getSelectionServar()
            : null;
          let entry = value;
          if (selectionServar)
            entry = selectionServar.repeated
              ? toSelectionList(selectionServar, value)
              : toSelection(value);
          const parsed = parseUserVal(
            entry,
            this._fieldKey,
            internalState[this._formUuid]?.client.formKey
          );
          if (Array.isArray(target) && isArrayIndex(property)) {
            const next = [...target];
            next[Number(property)] = parsed;
            realignFilePathMap(this._fieldKey, target, next);
          }
          target[property] = parsed;
          this._runFieldUpdate();
          return true;
        }
      });
    return fieldVal;
  }

  // set raw field value
  set value(val: FeatheryFieldTypes) {
    const formKey = internalState[this._formUuid]?.client.formKey;
    const selectionServar = this._getSelectionServar();
    const shaped = selectionServar
      ? toSelectionFieldValue(selectionServar, val)
      : val;
    const next = Array.isArray(shaped)
      ? shaped.map((entry) => parseUserVal(entry, this._fieldKey, formKey))
      : parseUserVal(shaped, this._fieldKey, formKey);
    realignFilePathMap(this._fieldKey, fieldValues[this._fieldKey], next);
    fieldValues[this._fieldKey] = next;
    this._runFieldUpdate();
  }

  // The servar when this field is a selection field. fieldValues is shared by
  // every loaded form, so a key that is not on this form is looked up on the
  // others.
  _getSelectionServar(): any {
    if (this._hiddenField) return null;
    const servar = internalState[this._formUuid]?.steps
      ? this._getSourceField()?.servar
      : null;
    if (servar) return isSelectionField(servar) ? servar : null;
    return findSelectionServars([this._fieldKey]).get(this._fieldKey) ?? null;
  }

  _getFormSpecificProps(): {
    type: string;
    displayText: string;
    required: boolean;
    onThisForm: boolean;
  } {
    const field = this._getSourceField();
    const type = field ? field.servar.type : '';
    const displayText = field ? field.servar.name : '';
    const required = field ? field.servar.required : false;
    const onThisForm = !!field;
    return { type, displayText, required, onThisForm };
  }

  _getSourceField(): any {
    if (this._sourceField === null && internalState) {
      this._sourceField = Object.values(
        internalState[this._formUuid].steps
      ).reduce((field: any, step: any) => {
        if (field) return field;
        return getStepFieldElements(step).find(
          (field: any) => field.servar.key === this._fieldKey
        );
      }, null);
    }
    return this._sourceField;
  }

  // read-only props that are only relevant to form fields
  get type(): string {
    const { type, onThisForm } = this._getFormSpecificProps();
    if (!onThisForm)
      console.warn(
        'The type property is only available for fields in this form'
      );
    return type;
  }

  set type(val: string) {
    console.warn('The type property is read-only');
  }

  get displayText(): string {
    const { displayText, onThisForm } = this._getFormSpecificProps();
    if (!onThisForm)
      console.warn(
        'The displayText property is only available for fields in this form'
      );
    return displayText;
  }

  set displayText(val: string) {
    console.warn('The displayText property is read-only');
  }

  get onThisForm(): boolean {
    const { onThisForm } = this._getFormSpecificProps();
    return onThisForm;
  }

  set onThisForm(val: boolean) {
    console.warn('The onThisForm property is read-only');
  }

  // Indicates that this field is a hidden field (not that it is hidden)
  get isHiddenField(): boolean {
    return this._hiddenField;
  }

  set isHiddenField(val: boolean) {
    console.warn('The isHiddenField property is read-only');
  }

  get required(): boolean {
    const { required, onThisForm } = this._getFormSpecificProps();
    if (!onThisForm)
      console.warn(
        'The required property is only available for fields in this form'
      );
    return required;
  }

  set required(flag: boolean) {
    const context = internalState[this._formUuid];
    context.updateFieldProperties(
      this._fieldKey,
      {
        required: flag
      },
      true
    );
  }

  // options for the field
  get options(): OptionType[] {
    const field = this._getSourceField();

    if (!field) return [];

    const meta = field.servar.metadata;
    const defaultOptions = meta.options.map(
      (option: string, index: number) => ({
        value: option,
        label: (meta.option_labels ?? [])[index],
        image: (meta.option_images ?? [])[index],
        ...(field.servar.type === 'button_group' && {
          icon: meta.option_icons?.[index] ?? null
        })
      })
    );
    if (!field.servar.repeated) return defaultOptions;

    const fieldVal = (fieldValues[this._fieldKey] ?? []) as any[];
    const fieldValuesLength = fieldVal.length;

    const repeatOptions = Array(fieldValuesLength).fill(defaultOptions);
    (meta.repeat_options ?? []).forEach((options: string[], index: number) => {
      if (options)
        repeatOptions[index] = options.map((option) => ({ value: option }));
    });

    return new Proxy(repeatOptions, {
      set: (target: any, property: any, value: any) => {
        target[property] = value;
        const context = internalState[this._formUuid];
        context.updateFieldOptions({ [this._fieldKey]: value }, property);
        return true;
      }
    });
  }

  // options for the field
  // you cannot modify the options directly in-place.
  // You need to explicitly set options to change.
  set options(newOptions: OptionType[]) {
    const context = internalState[this._formUuid];
    context.updateFieldOptions({ [this._fieldKey]: newOptions });
  }

  setStyles(newStyles: FieldStyles) {
    const context = internalState[this._formUuid];
    context.updateFieldStyles(this._fieldKey, newStyles);
  }

  // field placeholder text
  get placeholder(): string {
    const field = this._getSourceField();
    if (!field) return '';
    const context = internalState[this._formUuid];

    const defaultPlaceholder = field.properties.placeholder;
    if (!field.servar.repeated) return defaultPlaceholder;

    const fieldVal = (fieldValues[this._fieldKey] ?? []) as any[];
    const fieldValuesLength = fieldVal.length;

    const repeatPlaceholders: string[] =
      Array(fieldValuesLength).fill(defaultPlaceholder);
    (field.properties.repeat_placeholder ?? []).forEach(
      (placeholder: any, index: number) => {
        if (typeof placeholder === 'string')
          repeatPlaceholders[index] = placeholder;
      }
    );

    return new Proxy(repeatPlaceholders, {
      set: (target: any, idx: any, newVal: string) => {
        target[idx] = newVal;
        context.updateFieldProperties(this._fieldKey, {
          repeat_placeholder: target
        });

        return true;
      }
    });
  }

  set placeholder(val: string | string[]) {
    const field = this._getSourceField();
    const context = internalState[this._formUuid];

    if (!field) return;

    const key = Array.isArray(val) ? 'repeat_placeholder' : 'placeholder';
    context.updateFieldProperties(this._fieldKey, { [key]: val });
  }

  // is the field disabled
  get disabled(): boolean {
    const field = this._getSourceField();
    return field ? field.properties.disabled : false;
  }

  set disabled(flag: boolean) {
    const context = internalState[this._formUuid];
    context.updateFieldProperties(this._fieldKey, { disabled: flag });
  }

  // errors for a field - write only
  setError(errors: string | { index: number; message: string }) {
    internalState[this._formUuid].setFieldErrors({ [this._fieldKey]: errors });
  }

  // helper function to create a comparisonRule
  _comparisonRule(
    comparison: OPERATOR_CODE,
    values?: ({ id: string } | string)[]
  ): ResolvedComparisonRule {
    return {
      comparison,
      values: (values ?? []).map((v) =>
        typeof v === 'object'
          ? { field_key: v.id, field_id: v.id, field_type: 'servar' }
          : v
      ),
      field_id: null,
      field_key: this._fieldKey,
      field_type: 'servar'
    };
  }

  _executeLogic(
    comparison: OPERATOR_CODE,
    values?: ({ id: string } | string)[]
  ): boolean {
    return evalComparisonRule(this._comparisonRule(comparison, values));
  }

  /// ////////////////////////////////////////////////////////////////////////
  //
  // Comparison operator methods
  //
  /// ////////////////////////////////////////////////////////////////////////
  equals(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('equal', values);
  }

  notEquals(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_equal', values);
  }

  equalsIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('equal_ignore_case', values);
  }

  notEqualsIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_equal_ignore_case', values);
  }

  greaterThan(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('greater_than', values);
  }

  greaterThanOrEqual(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('greater_than_or_equal', values);
  }

  lessThan(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('less_than', values);
  }

  lessThanOrEqual(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('less_than_or_equal', values);
  }

  isFilled(): boolean {
    return this._executeLogic('is_filled');
  }

  isEmpty(): boolean {
    return this._executeLogic('is_empty');
  }

  isTrue(): boolean {
    return this._executeLogic('is_true');
  }

  isFalse(): boolean {
    return this._executeLogic('is_false');
  }

  contains(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('contains', values);
  }

  doesNotContain(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_contains', values);
  }

  containsIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('contains_ignore_case', values);
  }

  doesNotContainIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_contains_ignore_case', values);
  }

  startsWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('starts_with', values);
  }

  doesNotStartWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_starts_with', values);
  }

  endsWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('ends_with', values);
  }

  doesNotEndWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_ends_with', values);
  }

  isNumerical(): boolean {
    return this._executeLogic('is_numerical');
  }

  isText(): boolean {
    return this._executeLogic('is_text');
  }

  selectionsInclude(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('selections_include', values);
  }

  selectionsDoNotInclude(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('selections_dont_include', values);
  }

  hasSameLengthAs(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('equal_length', values);
  }

  doesNotHaveSameLengthAs(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_equal_length', values);
  }
}

// Proxy set traps see every property name; only numeric keys are repeat rows.
function isArrayIndex(property: unknown): boolean {
  return typeof property === 'string' && /^\d+$/.test(property);
}

export function parseUserVal(
  userVal: FeatheryFieldTypes,
  key: string,
  formKey?: string
) {
  let val: FeatheryFieldTypes | File = normalizeKnownAsciiValues(
    {
      [key]: userVal
    },
    formKey
  )[key];
  if (isBase64Image(val)) val = dataURLToFile(val, `${key}.png`);
  // If the value is a file type, convert the file or files (if repeated) to Promises
  return val instanceof File ? Promise.resolve(val) : val;
}

// Debounce the rerenders.
// Note: Even though we flushFieldUpdates at the end of event handling, this
// debounce is still needed for long running async logic rules that could
// complete after the event handling is done.
const debouncedFormRerender = debounce(() => rerenderAllForms(), 100);

// Runs a pending rule-triggered rerender now
export const flushFormRerender = () => debouncedFormRerender.flush();
