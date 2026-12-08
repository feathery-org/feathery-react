import { getFieldValues } from './init';

function isStepperFieldTruthy(fieldKey: string): boolean {
  const val = getFieldValues()[fieldKey];
  if (Array.isArray(val)) return val.length > 0;
  return !!val;
}

export function isStepperStepVisible(stepConfig: any): boolean {
  const cond = stepConfig?.visibility_condition;
  if (!cond || !stepConfig?.visibility_field_key) return true;
  const truthy = isStepperFieldTruthy(stepConfig.visibility_field_key);
  return cond === 'show' ? truthy : !truthy;
}

// Whether a step shows a checkmark. Only submitted steps count. When
// resetCompletionOnBack is on, steps ahead of the current one don't, so looping
// back doesn't leave stale checkmarks.
export function isStepperStepCompleted(
  isSubmitted: boolean,
  index: number,
  activeStep: number,
  resetCompletionOnBack: boolean
): boolean {
  return isSubmitted && !(resetCompletionOnBack && index > activeStep);
}

// A stepper step is reachable when it isn't the current step and either all-step navigation is on or it was already completed
export function isStepperStepReachable(
  isActive: boolean,
  allowAllNavigation: boolean,
  isCompleted: boolean
): boolean {
  return !isActive && (allowAllNavigation || isCompleted);
}

/** A 0-100 integer from a number or numeric string, else undefined */
export function toPercent(val: unknown): number | undefined {
  const num = typeof val === 'number' ? val : parseFloat(String(val ?? ''));
  if (!Number.isFinite(num)) return undefined;
  return Math.max(0, Math.min(100, Math.round(num)));
}

/**
 * Field keys a progress bar on the step reads, so the form re-renders it as
 * they change: its progress field, each stepper entry's visibility field and
 * the fields each checklist section tracks
 */
export function getProgressBarFieldReferences(step: any): Set<string> {
  const keys = new Set<string>();
  const add = (key: unknown) => {
    if (typeof key === 'string' && key) keys.add(key);
  };
  (step?.progress_bars ?? []).forEach((bar: any) => {
    const props = bar?.properties ?? {};
    add(props.progress_field_key);
    (props.entries ?? []).forEach((entry: any) => {
      add(entry?.visibility_field_key);
    });
    (props.checklist_entries ?? []).forEach((entry: any) =>
      (entry?.fields ?? []).forEach((field: any) => add(field?.field_key))
    );
  });
  return keys;
}
