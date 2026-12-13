// The `feathery` object rule code sees, checked at compile time against the rule API
// definition in client-utils, which editors and lint read. Type-only.
import type {
  EventOf,
  LogicRuleContext
} from '@feathery/client-utils/dist/logic-api';
import type {
  DocumentReviewTrigger,
  FieldData,
  FormContext,
  Trigger
} from './Form';
import type { getPrivateActions } from '../utils/sensitiveActions';
import type { httpHelpers } from '../utils/formHelperFunctions';
import type { RunLogicRuleParams } from '../utils/formActions/runLogicRule';

export interface ErrorEventDetails {
  errorFieldId: string;
  errorFieldType: string;
  errorMessage: string;
  elementRepeatIndex: number;
}

type ActionData = Record<string, any> & { type: string };

/** What each trigger event's call site adds to the rule context. */
export interface RuleEventProps {
  load: Record<never, never>;
  form_load: Record<never, never>;
  form_complete: Record<never, never>;
  submit: { submitFields: FieldData; trigger: Trigger; beforeSubmit: boolean };
  change: {
    trigger: Trigger;
    integrationData: Record<string, any>;
    valueRepeatIndex: number | null;
  };
  action: {
    trigger: Trigger;
    beforeClickActions: boolean;
    actions: string[];
    actionData: ActionData[];
  };
  // Validation errors carry no trigger
  error: { trigger?: Trigger } & ErrorEventDetails;
  view: { visibilityStatus: { elementId: string; isVisible: boolean } };
  document_review: { trigger: DocumentReviewTrigger };
}

export type RuleEvent = keyof RuleEventProps;

/** The form context plus the private actions every rule run gets. */
export type RuleRunnerContext = FormContext &
  ReturnType<typeof getPrivateActions>;

/** The event runner's context for one event, before it widens for the executor. */
export type RuleEventContext<E extends RuleEvent> = RuleRunnerContext &
  RuleEventProps[E];

/** What the executor adds; tool rules pass their typed inputs as params. */
export interface ExecutorContextAdditions {
  http: ReturnType<typeof httpHelpers>;
  params: RunLogicRuleParams;
}

// One-way on purpose: several members here are typed narrower than the definition,
// so a two-way check would flag them although rule code sees a compatible shape
type Mismatched<Actual, Expected> = {
  [K in keyof Expected & keyof Actual]: [Actual[K]] extends [Expected[K]]
    ? never
    : K;
}[keyof Expected & keyof Actual];

// `true` when the keys are exactly the definition's and each member's type satisfies it
type ExactContext<Actual, Expected> = [
  Exclude<keyof Expected, keyof Actual>,
  Exclude<keyof Actual, keyof Expected>,
  Mismatched<Actual, Expected>
] extends [never, never, never]
  ? true
  : {
      missing: Exclude<keyof Expected, keyof Actual>;
      undocumented: Exclude<keyof Actual, keyof Expected>;
      mismatched: Mismatched<Actual, Expected>;
    };

type Expect<T extends true> = T;
type ExpectAll<T extends Record<PropertyKey, true>> = T;

type SameKeys<A extends PropertyKey, B extends PropertyKey> = [
  Exclude<A, B>,
  Exclude<B, A>
] extends [never, never]
  ? true
  : { onlyHere: Exclude<A, B>; onlyInDefinition: Exclude<B, A> };

export type FormRuleContextChecks = ExpectAll<{
  [E in RuleEvent]: ExactContext<
    RuleEventContext<E> & ExecutorContextAdditions,
    LogicRuleContext<'form', E & EventOf<'form'>>
  >;
}>;

export type FormRuleEventChecks = Expect<SameKeys<RuleEvent, EventOf<'form'>>>;

export type ToolRuleContextChecks = Expect<
  ExactContext<
    RuleRunnerContext & ExecutorContextAdditions,
    LogicRuleContext<'tool', 'tool'>
  >
>;
