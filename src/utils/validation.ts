import { evalComparisonRule, ResolvedComparisonRule } from './logic';
import { setFormElementError } from './formHelperFunctions';
import { InlineErrors } from './inlineErrors';
import { ARRAY_FIELD_TYPES } from './fieldHelperFunctions';

import React from 'react';
import { stateFieldHasNoOptions } from './addressState';
import { fieldValues, initInfo } from './init';
import { getVisibleElements, getVisiblePositions } from './hideAndRepeats';
import { alignToSlider, getLinkedValue } from './valueBounds';
import { Trigger } from '../types/Form';
import internalState from './internalState';
import { replaceTextVariables } from '../elements/components/TextNodes';
import { getLoadedDefinition } from '../elementRuntime/loader';
import { getPropertyOverrides } from '../elementRuntime/formInstances';
import {
  isEmptyValue,
  resolveProperties,
  validateValue
} from '../elementRuntime/resolve';
// @ts-ignore
import isUrl from 'is-url';

export interface ResolvedCustomValidation {
  message: string;
  rules: ResolvedComparisonRule[];
}

const LETTER_MATCH = /[a-zA-Z]/;
const UPPERCASE_LETTER_MATCH = /[A-Z]/;
const LOWERCASE_LETTER_MATCH = /[a-z]/;
const NUMBER_MATCH = /\d/;
// eslint-disable-next-line no-useless-escape
const SYMBOL_MATCH = /[#$\.%&'()\+,-/:;<=>!?@\\\[\]\^_`{|}~\*]/;
const DOMAIN_ALLOWED_CHARACTERS = /^[a-zA-Z0-9.\\-]+$/;

/**
 * Validate elements on a form
 */
function validateElements({
  step,
  visiblePositions,
  internalId,
  triggerErrors,
  reportNativeErrors = true,
  errorType,
  formRef,
  errorCallback = () => {},
  setInlineErrors,
  trigger
}: {
  step: any;
  visiblePositions: any;
  internalId: string;
  triggerErrors: boolean;
  reportNativeErrors?: boolean;
  errorType: string;
  formRef: React.MutableRefObject<any>;
  errorCallback?: any;
  setInlineErrors: any;
  trigger?: Trigger;
}): {
  errors: { [fieldKey: string]: string };
  inlineErrors: InlineErrors;
  invalid: boolean;
} {
  let invalid = false;
  const inlineErrors: InlineErrors = {};
  // Validate against the slider values submit will store, then put the answers
  // back: validation also runs without submitting
  const settled = settleSliderValues(step, visiblePositions, internalId);
  const visibleElements = getVisibleElements(
    step,
    settled.visiblePositions,
    ['servar_fields', 'buttons'],
    true
  );
  const errors = visibleElements.reduce(
    (errors: any, { element, repeat, last, type: elementType }) => {
      let key, type;
      if (elementType === 'servar_fields') {
        if (isExemptFromValidation(element, step, repeat, last)) return errors;
        type = element.servar.type;
        key = element.servar.key;
      } else {
        // if not a servar, then a button
        type = 'button';
        key = element.id;
      }

      let message = validateElement(element, repeat, internalId);

      // We want to clear button errors when the button is not "relevant" to what the user is doing.
      // If the element is a button and was NOT the trigger or no trigger,
      // then we don't show the error.
      if (type === 'button' && ((trigger && key !== trigger.id) || !trigger))
        message = '';

      if (!(key in errors)) errors[key] = message;
      else if (Array.isArray(errors[key])) errors[key].push(message);
      else errors[key] = [errors[key], message];

      if (message && !invalid) invalid = true;

      let inputKey = key;
      if (type === 'matrix' && message && errorType === 'html5') {
        // The `${key}-${questionIndex}` suffix targets the specific unanswered
        // matrix question's DOM control, so it is only for HTML5 targeting.
        // Inline storage must keep the real servar key, otherwise the renderer
        // (which reads inlineErrors[servar.key]) never finds the message.
        let fieldValue: any = fieldValues[key];
        // handle repeated matrix fields
        if (repeat != null && Array.isArray(fieldValue))
          fieldValue = fieldValue[repeat] ?? {};
        const { questions } = element.servar.metadata;
        const questionIds = questions.map((q: { id: string }) => q.id);

        for (let i = 0; i < questionIds.length; i++) {
          const value = fieldValue[questionIds[i]];
          if (
            value === undefined ||
            (Array.isArray(value) && value.length === 0)
          ) {
            inputKey = `${key}-${i}`;
            break;
          }
        }
      }

      if (triggerErrors) {
        setFormElementError({
          formRef,
          errorCallback,
          fieldKey: key,
          inputKey,
          message,
          errorType: errorType,
          servarType: type,
          inlineErrors,
          index: repeat
        });
      }
      return errors;
    },
    {}
  );
  writeSliderValues(settled.replaced);
  if (triggerErrors) {
    setFormElementError({
      formRef,
      errorType: errorType,
      inlineErrors,
      setInlineErrors,
      triggerErrors: true,
      reportNativeErrors
    });
  }
  return { errors, inlineErrors, invalid };
}

// A set_value repeat adds a trailing row holding the default value, which isn't
// an answer until the user sets it, so it isn't validated
function isTrailingSetValueRow(element: any, repeat: any, last?: boolean) {
  return Boolean(
    element.servar.repeat_trigger === 'set_value' && last && repeat
  );
}

type SliderValue = { servar: any; repeat: any; value: number };

// A slider submits the value it shows within its range. Sliders can bound
// other fields, so this runs before any field is validated. Each pass aligns the
// original answers against the previous pass's results, so a slider bounded by
// another slider sees its settled value whatever order the fields are in.
// `sources` holds the values the result was aligned against, for rendering
function settleSliders(
  elements: { element: any; repeat: any; last?: boolean }[]
) {
  const answers = elements.flatMap(({ element, repeat, last }) => {
    const { servar } = element;
    if (servar?.type !== 'slider') return [];
    // Unlike validation, this skips the default row even when it's the only row
    if (servar.repeated && servar.repeat_trigger === 'set_value' && last)
      return [];
    const stored: any = fieldValues[servar.key];
    const value = servar.repeated ? stored?.[repeat] : stored;
    if (isFieldValueEmpty(value, servar)) return [];
    const num = Number(value);
    return Number.isFinite(num) ? [{ servar, repeat, num }] : [];
  });
  let aligned = answers.map(({ num }) => num);
  let sources: Record<string, any> = fieldValues;
  let shown = { aligned, sources };
  let settled = false;
  for (let pass = 0; !settled && pass <= answers.length; pass++) {
    // Repeated fields can't bound others, so only single sliders are sources
    sources = { ...fieldValues };
    answers.forEach(({ servar }, i) => {
      if (!servar.repeated) sources[servar.key] = aligned[i];
    });
    const next = answers.map(({ servar, num }) =>
      alignToSlider(num, servar, sources)
    );
    settled = next.every((value, i) => value === aligned[i]);
    aligned = next;
    if (pass === 0) shown = { aligned, sources };
  }
  // A chain settles within the passes, but sliders bounding each other in a
  // cycle can alternate forever, leaving where they stop up to the slider count.
  // Fall back to the first pass, aligned against the stored values
  if (!settled) ({ aligned, sources } = shown);
  return { answers, aligned, sources };
}

function getAlignedSliderValues(
  elements: { element: any; repeat: any; last?: boolean }[]
): SliderValue[] {
  const { answers, aligned } = settleSliders(elements);
  return answers.flatMap(({ servar, repeat, num }, i) =>
    aligned[i] === num ? [] : [{ servar, repeat, value: aligned[i] }]
  );
}

// The values a slider's linked range reads, so a slider bounded by another
// slider renders the range submit stores against
function getSliderSources(step: any, visiblePositions: any) {
  if (!step || !visiblePositions) return fieldValues;
  return settleSliders(
    getVisibleElements(step, visiblePositions, ['servar_fields'], true)
  ).sources;
}

function readSliderValue(servar: any, repeat: any) {
  const stored: any = fieldValues[servar.key];
  return servar.repeated ? stored?.[repeat] : stored;
}

// Writes each slider value and returns the values it replaced
function writeSliderValues(sliderValues: SliderValue[]): SliderValue[] {
  return sliderValues.map(({ servar, repeat, value }) => {
    const stored: any = fieldValues[servar.key];
    const previous = readSliderValue(servar, repeat);
    if (servar.repeated) stored[repeat] = value;
    else fieldValues[servar.key] = value;
    return { servar, repeat, value: previous };
  });
}

// Writes each visible slider's settled value. Returns the values it replaced
// and the visibility once hide-if rules see the settled values. Settled values
// can reveal or hide sliders, so each round puts the answers back and settles
// them again against the visibility the last round produced, until it stops
// changing. Starting from the answers each time keeps the result the same as
// the handles, which settle the answers against the rendered visibility
function settleSliderValues(
  step: any,
  visiblePositions: any,
  internalId: string
) {
  let replaced: SliderValue[] = [];
  let positions = visiblePositions;
  for (let pass = 0; pass <= step.servar_fields.length; pass++) {
    if (pass) writeSliderValues(replaced);
    replaced = writeSliderValues(
      getAlignedSliderValues(
        getVisibleElements(step, positions, ['servar_fields'], true)
      )
    );
    if (!pass && !replaced.length) break;
    const next = getVisiblePositions(step, internalId);
    const same = JSON.stringify(next) === JSON.stringify(positions);
    positions = next;
    if (same) break;
  }
  return { replaced, visiblePositions: positions };
}

// The step's visibility as hide-if rules see the values its sliders show,
// leaving the answers as they are. A blocked submit puts back answers the
// sliders can't show, and fields that the shown values reveal must stay
// reachable
function getSettledVisiblePositions(step: any, internalId: string) {
  const settled = settleSliderValues(
    step,
    getVisiblePositions(step, internalId),
    internalId
  );
  writeSliderValues(settled.replaced);
  return settled.visiblePositions;
}

// Submit stores the settled values before validating and resolving navigation,
// so both see what it sends, and snapshots the fields this returns as visible.
// If the submit is blocked before it's sent, restore puts back each answer that
// nothing has changed since
function storeAlignedSliderValues(
  step: any,
  visiblePositions: any,
  internalId: string
) {
  const settled = settleSliderValues(step, visiblePositions, internalId);
  const written = settled.replaced.map(({ servar, repeat }) =>
    readSliderValue(servar, repeat)
  );
  const restore = () => {
    writeSliderValues(
      settled.replaced.filter(
        ({ servar, repeat }, i) =>
          readSliderValue(servar, repeat) === written[i]
      )
    );
  };
  return { visiblePositions: settled.visiblePositions, restore };
}

/**
 * Rows a submit never validates: the trailing auto-added repeat row, which may
 * still hold its default value, and a state field with no states to pick.
 */
function isExemptFromValidation(
  element: any,
  step: any,
  repeat: any,
  last: boolean
): boolean {
  if (isTrailingSetValueRow(element, repeat, last)) return true;
  // A state field disabled for want of states can never be filled in
  return stateFieldHasNoOptions(element, step, fieldValues, repeat);
}

/**
 * Whether one field would pass a submit's validation right now, across every
 * visible row, without touching the DOM or inline errors. Drives autosave: a
 * field is only flushed once it is in a state the step could be submitted in.
 */
function isFieldValid({
  step,
  visiblePositions,
  fieldKey
}: {
  step: any;
  visiblePositions: any;
  fieldKey: string;
}): boolean {
  const elements = getVisibleElements(
    step,
    visiblePositions,
    ['servar_fields'],
    true
  ).filter(({ element }) => element.servar.key === fieldKey);
  // A field with nothing visible (hidden, or on another step) isn't saved
  return (
    elements.length > 0 &&
    elements.every(({ element, repeat, last }) => {
      // The trailing row a set_value repeat adds is only exempt while it's
      // untouched: mid-typing it's the last row until the next one renders
      const trailingRowStarted =
        element.servar.repeat_trigger === 'set_value' &&
        last &&
        repeat &&
        !isFieldValueEmpty(
          (fieldValues[fieldKey] as any)?.[repeat],
          element.servar
        );
      return (
        (!trailingRowStarted &&
          isExemptFromValidation(element, step, repeat, last)) ||
        !validateElement(element, repeat)
      );
    })
  );
}

/**
 * Performs all default/standard and custom validations on a field/element
 * and returns any validation message.
 */
function validateElement(
  element: {
    servar?: {
      type: string;
      key: string;
      metadata?: any;
      required: boolean;
      repeated: boolean;
    };
    validations?: ResolvedCustomValidation[];
  },
  repeat: any,
  internalId?: string
): string {
  const { servar, validations } = element;

  // First priority is custom validations for servar fields
  if (validations) {
    const firstMatchingValidation = validations.find((validation) =>
      validation.rules.every((rule) => evalComparisonRule(rule, repeat))
    );
    if (firstMatchingValidation) return firstMatchingValidation.message;
  }

  // Now apply any standard validations
  if (servar) {
    let fieldVal: any = fieldValues[servar.key];
    if (servar.repeated) fieldVal = fieldVal[repeat];
    if (servar.metadata?.element)
      return getElementInstanceError(element, fieldVal, internalId);
    const errorMsg = getStandardFieldError(fieldVal, servar, repeat);
    if (errorMsg) return errorMsg;
  }

  return '';
}

/**
 * A field-kind element instance decides for itself what counts as empty and
 * what is valid. Until its artifact has loaded only the required check runs.
 */
function getElementInstanceError(
  instance: any,
  value: unknown,
  internalId = ''
): string {
  const definition =
    internalState[internalId]?.elementDefinitions?.[
      `${instance.definition_id}:${instance.version}`
    ];
  const element = definition
    ? getLoadedDefinition(definition.artifact_url)
    : undefined;
  if (isEmptyValue(element, value))
    return instance.servar.required ? initInfo().defaultErrors.required : '';
  if (!element) return '';
  const properties = resolveProperties(element, instance.properties, {
    overrides: getPropertyOverrides(internalId, instance.id),
    fieldValues,
    resolveText: replaceTextVariables
  });
  return validateValue(element, value, properties);
}

//
// Standard Validations
//
const emailPatternStr =
  "^[a-zA-Z0-9.!#$%&'*+\\/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]{2,63})+$";
const emailPattern = new RegExp(emailPatternStr);

let phoneLib: any = null;
let phoneLibPromise: Promise<any> = Promise.resolve();
const loadPhoneValidator = () => {
  phoneLibPromise = import(
    /* webpackChunkName: "libphonenumber" */ 'libphonenumber-js'
  ).then((mod) => {
    phoneLib = mod;
    return mod;
  });
};

// The phone library is only preloaded when the form has a phone field, so
// actions that validate phone numbers from other field types must load it
const ensurePhoneValidator = async () => {
  if (!phoneLib) loadPhoneValidator();
  await phoneLibPromise;
};

const validators = {
  email: (a: string) => {
    if (!a) return false;
    const parts = a.split('@');
    if (parts.length !== 2) return false;
    // Email handle cannot end with '.'
    const part = parts[0];
    if (part.endsWith('.') || part.startsWith('.')) return false;
    if (part.includes('..')) return false;

    return emailPattern.test(a);
  },
  phone: (a: string) => {
    try {
      return phoneLib.isValidPhoneNumber(`+${a}`);
    } catch (e) {
      // Invalid phone number
      return false;
    }
  },
  url: (a: string) => {
    if (!isUrl(a)) return false;
    try {
      const urlObj = new URL(a);
      if (!urlObj) return false;
      const hostname = urlObj.hostname;
      if (hostname.length >= 64) return false;
      if (!DOMAIN_ALLOWED_CHARACTERS.test(hostname)) return false;
      const parts = hostname.split('.');
      if (parts.some((part) => !part)) return false;
      // Last part of domain cannot contain digit
      if (NUMBER_MATCH.test(parts[parts.length - 1])) return false;
      // Colon at end of hostname gets filtered out by URL object but
      // should be invalid
      if (a[urlObj.origin.length] === ':') return false;
      // Check for filtered out special characters, e.g.
      // https://@google.com -> https://google.com
      if (!a.toLowerCase().includes(`/${hostname.toLowerCase()}`)) return false;
      return parts.length > 1;
    } catch (e) {
      return false;
    }
  }
};

function isFieldValueEmpty(value: any, servar: any) {
  if (ARRAY_FIELD_TYPES.includes(servar.type)) {
    if (!value || value.length === 0) return true;

    // For file uploads and button groups, check if array contains only null/falsy values
    if (['file_upload', 'button_group'].includes(servar.type)) {
      // In repeatable containers, file upload values are stored as individual Files (not arrays)
      // because changeValue extracts value[0] for each row. Handle both cases:
      if (!Array.isArray(value)) {
        return !value; // Single file or null (from repeatable container)
      }
      if (value.every((val: any) => !val)) {
        return true;
      }
    }

    // If 'other' is selected for checkbox group, make sure it has a value
    return servar.type === 'multiselect' && value.some((val: any) => !val);
  }

  let noVal;
  switch (servar.type) {
    case 'matrix':
      // Each key in value needs to have an array with at least one value
      noVal = servar.metadata.questions.some(
        ({ id }: any) => !value[id] || value[id].length === 0
      );
      break;
    case 'select':
    case 'signature':
    case 'audio_recording':
      noVal = !value;
      break;
    case 'checkbox':
      // eslint-disable-next-line camelcase
      noVal = !value && servar.metadata?.must_check;
      break;
    case 'payment_method':
      noVal = !value?.complete;
      break;
    case 'rating':
      noVal = !value;
      break;
    default:
      if (typeof value === 'string') value = value.trim();
      noVal = ['', null, undefined].includes(value);
      break;
  }
  return noVal;
}

// Static bounds are left to the input mask; only linked bounds are checked here
function getValueBoundError(
  value: number,
  servar: any,
  defaultErrors: Record<string, string>
) {
  const min = getLinkedValue(servar.metadata?.min_value_field_key);
  const max = getLinkedValue(servar.metadata?.max_value_field_key);
  if (min !== undefined && value < min)
    return defaultErrors.minimum_value.replace('{value}', String(min));
  if (max !== undefined && value > max)
    return defaultErrors.maximum_value.replace('{value}', String(max));
  return '';
}

/**
 * Default validations.
 * Returns the error message for a field value if it's invalid.
 * Returns an empty string if it's valid.
 */
function getStandardFieldError(value: any, servar: any, repeat: any) {
  const defaultErrors = initInfo().defaultErrors;

  if (isFieldValueEmpty(value, servar)) {
    // If no value, error if field is required
    return servar.required ? defaultErrors.required : '';
  }

  if (servar.min_length && value.length < servar.min_length) {
    return defaultErrors.minimum.replace('{length}', servar.min_length);
  }

  const defaultErr = defaultErrors[servar.type];
  // Check if value is badly formatted
  if (servar.type === 'phone_number' && !validators.phone(value)) {
    // A custom logic rule may erroneously store a leading '+'. If the number
    // is otherwise valid, strip it so validation and step submission see the
    // digits-only value
    const stripped =
      typeof value === 'string' ? value.replace(/^\++/, '') : value;
    if (stripped !== value && validators.phone(stripped)) {
      if (servar.repeated) {
        // @ts-ignore
        fieldValues[servar.key][repeat] = stripped;
      } else fieldValues[servar.key] = stripped;
      return '';
    }
    return defaultErr;
  } else if (servar.type === 'email' && !validators.email(value)) {
    return defaultErr;
  } else if (servar.type === 'url' && !validators.url(value)) {
    // Try appending https since user may have just omitted the protocol
    const newVal = 'https://' + value;
    if (validators.url(newVal)) {
      if (servar.repeated) {
        // @ts-ignore
        fieldValues[servar?.key][repeat] = newVal;
      } else fieldValues[servar.key] = newVal;
      return '';
    }
    return defaultErr;
  } else if (
    servar.type === 'ssn' &&
    value.length !== (servar.metadata.last_four_digits ? 4 : 9)
  ) {
    return defaultErr;
  } else if (
    servar.type === 'pin_input' &&
    value.length !== servar.max_length
  ) {
    return defaultErr;
  } else if (servar.type === 'password') {
    const meta = servar.metadata;
    const msg = (key: string) => `Your password must have at least 1 ${key}`;
    if (meta.letter_required && !LETTER_MATCH.test(value)) return msg('letter');
    if (meta.uppercase_letter_required && !UPPERCASE_LETTER_MATCH.test(value))
      return msg('uppercase letter');
    if (meta.lowercase_letter_required && !LOWERCASE_LETTER_MATCH.test(value))
      return msg('lowercase letter');
    if (meta.number_required && !NUMBER_MATCH.test(value)) return msg('number');
    if (meta.symbol_required && !SYMBOL_MATCH.test(value)) return msg('symbol');
  } else if (servar.type === 'integer_field') {
    return getValueBoundError(Number(value), servar, defaultErrors);
  }

  // No error
  return '';
}

export {
  validateElement,
  validateElements,
  storeAlignedSliderValues,
  getSettledVisiblePositions,
  getSliderSources,
  isFieldValid,
  getStandardFieldError,
  isFieldValueEmpty,
  emailPatternStr,
  loadPhoneValidator,
  ensurePhoneValidator,
  validators,
  phoneLibPromise,
  phoneLib
};
