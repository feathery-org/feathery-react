import { getFieldValues } from './init';
import {
  getVisiblePositions,
  stepElementTypes,
  VisiblePositions
} from './hideAndRepeats';
import { isFieldValueEmpty } from './validation';

export type ChecklistStatus = 'complete' | 'partial' | 'empty';

export type ChecklistField = {
  field?: string;
  field_type?: '' | 'servar' | 'hidden';
  field_key?: string;
};

export type ChecklistEntry = {
  label: string;
  fields?: ChecklistField[];
  // Text at the end of the row, e.g. who covers a role. Supports {{field}}
  // variables; empty_detail shows while the section is not started
  detail?: string;
  empty_detail?: string;
};

const positionKey = (el: any) => (el?.position ?? []).join(',') || 'root';

/** Keys of the fields an entry tracks (the backend fills in field_key) */
export function getChecklistKeys(entry: ChecklistEntry): string[] {
  return (entry?.fields ?? [])
    .map((f) => f?.field_key)
    .filter((key): key is string => !!key);
}

type TrackedField = {
  key: string;
  element?: any;
  // The step the field is on, if it's a form field
  stepKey?: string;
  onActiveStep: boolean;
};

const findOnStep = (step: any, key: string) =>
  step?.servar_fields?.find((el: any) => el.servar?.key === key);

/**
 * Where a tracked field lives: the open step first, then any other step of
 * the form, so its servar (type, required) is known wherever it is
 */
function locateField(
  key: string,
  activeStep?: any,
  steps?: Record<string, any>
): TrackedField {
  const current = findOnStep(activeStep, key);
  if (current)
    return {
      key,
      element: current,
      stepKey: activeStep.key,
      onActiveStep: true
    };
  for (const step of Object.values(steps ?? {})) {
    const element = findOnStep(step, key);
    if (element)
      return { key, element, stepKey: step.key, onActiveStep: false };
  }
  return { key, onActiveStep: false };
}

/**
 * Show/hide flags by step: the open step's come from the form; other steps'
 * are worked out on demand (once per step) from the current field values, so
 * a field a rule hides on another step doesn't count against its section
 */
type VisibilityLookup = (field: TrackedField) => boolean[] | undefined;

function visibilityLookup(
  visiblePositions?: VisiblePositions,
  steps?: Record<string, any>,
  internalId?: string
): VisibilityLookup {
  const byStep: Record<string, VisiblePositions | null> = {};
  return ({ element, stepKey, onActiveStep }) => {
    const key = positionKey(element);
    if (onActiveStep) return visiblePositions?.[key];
    if (!stepKey || !internalId) return undefined;
    if (!(stepKey in byStep)) {
      const step = steps?.[stepKey];
      // A copy, since working out the flags sorts the step's containers, with
      // every element list present
      const copy = step ? { ...step } : null;
      if (copy)
        stepElementTypes.forEach((type: string) => {
          copy[type] = Array.isArray(step[type]) ? [...step[type]] : [];
        });
      byStep[stepKey] = copy ? getVisiblePositions(copy, internalId) : null;
    }
    return byStep[stepKey]?.[key];
  };
}

const isVisible = (field: TrackedField, lookup: VisibilityLookup) => {
  if (!field.element) return true;
  const flags = lookup(field);
  return !flags || flags.some(Boolean);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && Object.getPrototypeOf(value) === Object.prototype;

/** Whether a value without a known field type holds an answer */
function hasValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.some(hasValue);
  if (isPlainObject(value)) return Object.values(value).some(hasValue);
  return true;
}

/**
 * Whether one value (a row, for repeated fields) of a form field is answered.
 * Values a field starts with before anyone touches it don't count: an
 * unchecked checkbox, a 0 rating, a slider or color left at its default.
 */
function isAnswered(value: unknown, servar: any): boolean {
  if (!hasValue(value)) return false;
  const meta = servar.metadata ?? {};
  switch (servar.type) {
    case 'checkbox':
      return value === true;
    case 'rating':
      return Number(value) > 0;
    case 'slider': {
      // As the slider starts: a blank default falls back to the minimum
      const start = meta.default_value || (servar.min_length ?? 0);
      return Number(value) !== Number(start);
    }
    case 'hex_color':
      return (
        String(value).toUpperCase() !==
        String(meta.default_value || 'FFFFFFFF').toUpperCase()
      );
    case 'matrix':
      // Answered once every question is, as required validation checks
      return Array.isArray(meta.questions)
        ? !isFieldValueEmpty(value, servar)
        : true;
    default:
      return !isFieldValueEmpty(value, servar);
  }
}

function isFieldFilled({ key, element }: TrackedField): boolean {
  const value = getFieldValues()[key];
  const servar = element?.servar;
  if (!servar) return hasValue(value);
  if (servar.repeated && Array.isArray(value))
    return value.some((row) => isAnswered(row, servar));
  return isAnswered(value, servar);
}

/**
 * How filled in an entry's fields are. Fields a show/hide rule hides, on any
 * step, don't count, and a section whose fields are all hidden
 * has nothing left to fill, so it's complete. When any tracked field is
 * required only the required ones decide "complete"; otherwise every field
 * must be filled. `steps` (the form's steps by key) lets fields on other
 * steps be read by type and required flag too.
 */
export function getChecklistStatus(
  entry: ChecklistEntry,
  step?: any,
  visiblePositions?: Record<string, boolean[]>,
  steps?: Record<string, any>,
  internalId?: string
): ChecklistStatus {
  const keys = getChecklistKeys(entry);
  const lookup = visibilityLookup(visiblePositions, steps, internalId);
  const tracked = keys
    .map((key) => locateField(key, step, steps))
    .filter((field) => isVisible(field, lookup));
  if (!tracked.length) return keys.length ? 'complete' : 'empty';

  const required = tracked.filter(({ element }) => element?.servar?.required);
  const decisive = required.length ? required : tracked;
  if (decisive.every(isFieldFilled)) return 'complete';
  return tracked.some(isFieldFilled) ? 'partial' : 'empty';
}

export type ChecklistTarget =
  | { type: 'scroll' }
  | { type: 'step'; stepKey: string };

/**
 * What clicking an entry does: scroll to a tracked field shown on the open
 * step, else open the step holding its first tracked field. Null when none of
 * its fields can be reached, e.g. hidden fields or ones a rule hides.
 */
export function getChecklistTarget(
  entry: ChecklistEntry,
  step?: any,
  visiblePositions?: Record<string, boolean[]>,
  steps?: Record<string, any>,
  internalId?: string
): ChecklistTarget | null {
  const lookup = visibilityLookup(visiblePositions, steps, internalId);
  const fields = getChecklistKeys(entry)
    .map((key) => locateField(key, step, steps))
    .filter((f) => isVisible(f, lookup));
  if (fields.some((f) => f.onActiveStep)) return { type: 'scroll' };
  const elsewhere = fields.find((f) => !f.onActiveStep && f.stepKey);
  return elsewhere?.stepKey
    ? { type: 'step', stepKey: elsewhere.stepKey }
    : null;
}
