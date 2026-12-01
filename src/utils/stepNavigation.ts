import { getStepDepthMap } from './stepHelperFunctions';

export type StepNavigation = {
  // Steps the current one can go back to, then forward to, by step key
  previous: string[];
  next: string[];
};

function pairKeys(
  conditions: any[] | undefined,
  attr: 'previous_step_key' | 'next_step_key'
): Set<string> {
  return new Set((conditions ?? []).map((cond: any) => cond[attr]));
}

// The steps a tester can jump to from the current one: navigation targets split
// into back and forward by the form's flow, as the test form's step navigator
// lists them
export function getStepNavigation(
  allSteps: Record<string, any>,
  curStep: any
): StepNavigation {
  const previous = new Set<string>();
  const next = new Set<string>();
  const prevCondKeys = pairKeys(
    curStep.previous_conditions,
    'previous_step_key'
  );
  const nextCondKeys = pairKeys(curStep.next_conditions, 'next_step_key');

  // A one-way link keeps its direction; a two-way link is sorted by depth below
  const bidirectional: string[] = [];
  prevCondKeys.forEach((key) => {
    if (nextCondKeys.has(key)) bidirectional.push(key);
    else previous.add(key);
  });
  nextCondKeys.forEach((key) => {
    if (!prevCondKeys.has(key)) next.add(key);
  });

  const depthMap = getStepDepthMap(allSteps);
  if (curStep.key in depthMap) {
    const curDepth = depthMap[curStep.key];
    bidirectional.forEach((key) => {
      if (depthMap[key] < curDepth) previous.add(key);
      else next.add(key);
    });
  } else {
    // A floating step can always go forward to the origin step
    const originStep = Object.values(allSteps).find((step: any) => step.origin);
    if (originStep) next.add(originStep.key);
  }

  // The first step can go back to any floating step
  if (curStep.origin) {
    Object.keys(allSteps).forEach((stepKey) => {
      if (!(stepKey in depthMap)) previous.add(stepKey);
    });
  }

  return { previous: Array.from(previous), next: Array.from(next) };
}
