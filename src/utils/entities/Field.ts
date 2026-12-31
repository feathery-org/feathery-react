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
import { markFieldsSetByLogic } from '../fieldValueSources';

/*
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

/**
 * A field's value and properties, read and changed through `context.fields[<fieldId>]`
 * in event handlers, the context ref and advanced logic rules.
 *
 * @remarks
 * `context.fields` holds every form field and hidden field you have, not just the
 * ones on the loaded form. Comparison methods take strings or other fields, and
 * return true if any of the values passed matches.
 *
 * @example
 * ```ts
 * const { age, plan, email } = context.fields;
 * if (age.lessThan('18')) plan.value = 'student';
 * email.required = plan.equals('business');
 * ```
 *
 * @category Events & context
 */
export default class Field {
  /** @internal */
  _fieldKey = '';
  /** @internal */
  _formUuid = '';
  /** @internal */
  _hiddenField = false;
  /** @internal */
  _sourceField: any = null;

  /** @internal */
  constructor(fieldKey: string, formUuid: string, hiddenField = false) {
    this._fieldKey = fieldKey;
    this._formUuid = formUuid;
    this._hiddenField = hiddenField;
  }

  /** The field ID. Read-only. */
  get id(): string {
    return this._fieldKey;
  }

  /** @internal */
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

  /** Resets the value to the field's default (`null` for hidden fields) and saves it. */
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
  /**
   * The field value. Read/write: assigning saves the new value.
   *
   * An array for multi-value and repeating fields, where `field.value[0] = ...` also saves.
   * File values are promises of a `File`; a Base64 image is converted to a PNG file.
   * `null` if the field has no value.
   */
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
  /** @internal */
  _getSelectionServar(): any {
    if (this._hiddenField) return null;
    const servar = internalState[this._formUuid]?.steps
      ? this._getSourceField()?.servar
      : null;
    if (servar) return isSelectionField(servar) ? servar : null;
    return findSelectionServars([this._fieldKey]).get(this._fieldKey) ?? null;
  }

  /** @internal */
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

  /** @internal */
  _getSourceField(): any {
    if (this._sourceField === null && internalState) {
      this._sourceField = Object.values(
        internalState[this._formUuid].steps
      ).reduce((field: any, step: any) => {
        if (field) return field;
        return step.servar_fields.find(
          (field: any) => field.servar.key === this._fieldKey
        );
      }, null);
    }
    return this._sourceField;
  }

  // read-only props that are only relevant to form fields
  /**
   * The field type, e.g. `text_field` or `checkbox`. Read-only, and only available for fields on the loaded form.
   */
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

  /**
   * The label shown to the user with the field. Read-only, and only available for fields on the loaded form.
   */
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

  /**
   * `true` if the field is on the loaded form, `false` if it belongs to another form. Read-only.
   */
  get onThisForm(): boolean {
    const { onThisForm } = this._getFormSpecificProps();
    return onThisForm;
  }

  set onThisForm(val: boolean) {
    console.warn('The onThisForm property is read-only');
  }

  // Indicates that this field is a hidden field (not that it is hidden)
  /**
   * `true` for hidden fields, the fields that store data without appearing on the form. Read-only.
   */
  get isHiddenField(): boolean {
    return this._hiddenField;
  }

  set isHiddenField(val: boolean) {
    console.warn('The isHiddenField property is read-only');
  }

  /** Whether the field must be filled before the step can be submitted. Read/write. */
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
  /**
   * The options the user can pick from, for fields that have them (dropdowns, radio buttons, etc.). Read/write.
   *
   * Assign a new array to change them; edits to the existing array are not picked up.
   * Each option is `{ value, label?, image? }`, or a plain string when setting.
   */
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

  /**
   * Updates the field's styles at runtime, e.g. `field.setStyles({ background_color: 'FF0000' })`.
   * @param newStyles - Style properties to change.
   */
  setStyles(newStyles: FieldStyles) {
    const context = internalState[this._formUuid];
    context.updateFieldStyles(this._fieldKey, newStyles);
  }

  // field placeholder text
  /**
   * Placeholder text shown while the field is empty. Read/write; an array for repeating fields.
   */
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
  /** Whether the field is disabled. Read/write. */
  get disabled(): boolean {
    const field = this._getSourceField();
    return field ? field.properties.disabled : false;
  }

  set disabled(flag: boolean) {
    const context = internalState[this._formUuid];
    context.updateFieldProperties(this._fieldKey, { disabled: flag });
  }

  // errors for a field - write only
  /**
   * Shows an error on the field. While a field has an error, the step can't be submitted.
   *
   * Pass a message, or `{ index, message }` to target one repetition of a repeating field.
   *
   * @example
   * ```ts
   * const { email } = context.fields;
   * if (!email.contains('@')) email.setError('Enter a valid email');
   * ```
   */
  setError(errors: string | { index: number; message: string }) {
    internalState[this._formUuid].setFieldErrors({ [this._fieldKey]: errors });
  }

  // helper function to create a comparisonRule
  /** @internal */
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

  /** @internal */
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
  /**
   * Returns true if the field **equals** any of the values passed.
   * @category Comparison methods
   */
  equals(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('equal', values);
  }

  /**
   * Returns true if the field **does not equal** any of the values passed.
   * @category Comparison methods
   */
  notEquals(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_equal', values);
  }

  /**
   * Returns true if the field equals, ignoring case, any of the values passed.
   * @category Comparison methods
   */
  equalsIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('equal_ignore_case', values);
  }

  /**
   * Returns true if the field does not equal, ignoring case, any of the values passed.
   * @category Comparison methods
   */
  notEqualsIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_equal_ignore_case', values);
  }

  /**
   * Returns true if the field is **greater than** any of the values passed.
   * @category Comparison methods
   */
  greaterThan(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('greater_than', values);
  }

  /**
   * Returns true if the field is **greater than or equal to** any of the values passed.
   * @category Comparison methods
   */
  greaterThanOrEqual(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('greater_than_or_equal', values);
  }

  /**
   * Returns true if the field is **less than** any of the values passed.
   * @category Comparison methods
   */
  lessThan(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('less_than', values);
  }

  /**
   * Returns true if the field is **less than or equal to** any of the values passed.
   * @category Comparison methods
   */
  lessThanOrEqual(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('less_than_or_equal', values);
  }

  /**
   * Returns true if the field has a value, set by the user or by logic.
   * @category Comparison methods
   */
  isFilled(): boolean {
    return this._executeLogic('is_filled');
  }

  /**
   * Returns true if the field has no value.
   * @category Comparison methods
   */
  isEmpty(): boolean {
    return this._executeLogic('is_empty');
  }

  /**
   * Returns true if the field value is true or truthy.
   * @category Comparison methods
   */
  isTrue(): boolean {
    return this._executeLogic('is_true');
  }

  /**
   * Returns true if the field value is false or falsy.
   * @category Comparison methods
   */
  isFalse(): boolean {
    return this._executeLogic('is_false');
  }

  /**
   * Returns true if the field text **contains** the text of any of the values passed. Case-sensitive.
   * @category Comparison methods
   */
  contains(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('contains', values);
  }

  /**
   * Returns true if the field text **does not contain** the text of any of the values passed. Case-sensitive.
   * @category Comparison methods
   */
  doesNotContain(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_contains', values);
  }

  /**
   * Returns true if the field text contains, ignoring case, the text of any of the values passed.
   * @category Comparison methods
   */
  containsIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('contains_ignore_case', values);
  }

  /**
   * Returns true if the field text does not contain, ignoring case, the text of any of the values passed.
   * @category Comparison methods
   */
  doesNotContainIgnoreCase(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_contains_ignore_case', values);
  }

  /**
   * Returns true if the field text **starts with** the text of any of the values passed. Case-sensitive.
   * @category Comparison methods
   */
  startsWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('starts_with', values);
  }

  /**
   * Returns true if the field text **does not start with** the text of any of the values passed. Case-sensitive.
   * @category Comparison methods
   */
  doesNotStartWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_starts_with', values);
  }

  /**
   * Returns true if the field text **ends with** the text of any of the values passed. Case-sensitive.
   * @category Comparison methods
   */
  endsWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('ends_with', values);
  }

  /**
   * Returns true if the field text **does not end with** the text of any of the values passed. Case-sensitive.
   * @category Comparison methods
   */
  doesNotEndWith(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('not_ends_with', values);
  }

  /**
   * Returns true if the field value is a number.
   * @category Comparison methods
   */
  isNumerical(): boolean {
    return this._executeLogic('is_numerical');
  }

  /**
   * Returns true if the field value is text and not a number.
   * @category Comparison methods
   */
  isText(): boolean {
    return this._executeLogic('is_text');
  }

  /**
   * For multi-value fields: returns true if any selected value exactly equals any of the values passed.
   * @category Comparison methods
   */
  selectionsInclude(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('selections_include', values);
  }

  /**
   * For multi-value fields: returns true if no selected value exactly equals any of the values passed.
   * @category Comparison methods
   */
  selectionsDoNotInclude(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('selections_dont_include', values);
  }

  /**
   * Returns true if the field holds as many values as any of the values passed.
   * @category Comparison methods
   */
  hasSameLengthAs(...values: ({ id: string } | string)[]): boolean {
    return this._executeLogic('equal_length', values);
  }

  /**
   * Returns true if the field does not hold as many values as any of the values passed.
   * @category Comparison methods
   */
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
