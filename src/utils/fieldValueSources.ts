/*
 * Who wrote each field's current value, so a step submit can report the fields
 * only logic set: logic and SDK saves never send field-change emails. Global,
 * like the fieldValues it describes.
 */
const logicSetFieldKeys = new Set<string>();
const fillerEnteredFieldKeys = new Set<string>();

/** A logic rule or the host page's code wrote these fields' values. */
export function markFieldsSetByLogic(fieldKeys: string[]): void {
  fieldKeys.forEach((fieldKey) => logicSetFieldKeys.add(fieldKey));
}

/** The filler entered a value in this field. */
export function markFieldEnteredByFiller(fieldKey: string): void {
  fillerEnteredFieldKeys.add(fieldKey);
}

/**
 * The given fields whose value logic set and the filler never entered. A filler
 * value that a rule later reformats still counts as the filler's.
 */
export function getFieldsSetOnlyByLogic(fieldKeys: string[]): string[] {
  return fieldKeys.filter(
    (fieldKey) =>
      logicSetFieldKeys.has(fieldKey) && !fillerEnteredFieldKeys.has(fieldKey)
  );
}

export function resetFieldValueSources(): void {
  logicSetFieldKeys.clear();
  fillerEnteredFieldKeys.clear();
}
