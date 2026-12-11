/*
 * Who wrote each field's current value, so a step submit can report the fields
 * only logic set: logic and SDK saves never send field-change emails. Global,
 * like the fieldValues it describes.
 */
const logicSetFieldKeys = new Set<string>();
const fieldKeysSetOutsideLogic = new Set<string>();

/** A logic rule or the host page's code wrote these fields' values. */
export function markFieldsSetByLogic(fieldKeys: string[]): void {
  fieldKeys.forEach((fieldKey) => logicSetFieldKeys.add(fieldKey));
}

/** The filler or the form itself (an element action, integration or autocomplete) wrote these fields' values. */
export function markFieldsSetOutsideLogic(fieldKeys: string[]): void {
  fieldKeys.forEach((fieldKey) => fieldKeysSetOutsideLogic.add(fieldKey));
}

/**
 * The given fields whose value logic set and nothing else ever wrote. A filler
 * value that a rule later reformats still counts as the filler's.
 */
export function getFieldsSetOnlyByLogic(fieldKeys: string[]): string[] {
  return fieldKeys.filter(
    (fieldKey) =>
      logicSetFieldKeys.has(fieldKey) && !fieldKeysSetOutsideLogic.has(fieldKey)
  );
}

export function resetFieldValueSources(): void {
  logicSetFieldKeys.clear();
  fieldKeysSetOutsideLogic.clear();
}
