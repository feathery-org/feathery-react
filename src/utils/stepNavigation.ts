import { getStepDepthMap } from './stepHelperFunctions';

export type StepNavigation = {
  previous: string[];
  next: string[];
};

function pairKeys(
  conditions: any[] | undefined,
  attr: 'previous_step_key' | 'next_step_key'
): Set<string> {
  return new Set((conditions ?? []).map((cond: any) => cond[attr]));
}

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
    const originStep = Object.values(allSteps).find((step: any) => step.origin);
    if (originStep) next.add(originStep.key);
  }

  if (curStep.origin) {
    Object.keys(allSteps).forEach((stepKey) => {
      if (!(stepKey in depthMap)) previous.add(stepKey);
    });
  }

  return { previous: Array.from(previous), next: Array.from(next) };
}
