const savedStepKeys: Record<string, string> = {};

export function getSavedStepKey(formId: string): string | undefined {
  const savedKey = savedStepKeys[formId];
  if (savedKey) {
    delete savedStepKeys[formId];
    return savedKey;
  }
  return undefined;
}

export function setSavedStepKey(formId: string, stepKey: string) {
  savedStepKeys[formId] = stepKey;
}
