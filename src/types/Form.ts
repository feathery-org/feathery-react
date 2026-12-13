import { FeatheryFieldTypes } from '../utils/init';
import { getFormContext } from '../utils/formContext';

/** Custom props per element, keyed by element ID. */
export interface ElementProps {
  [fieldId: string]: {
    [propName: string]: string;
  };
}

/** Shows the form as a popup over the page instead of inline. */
export interface PopupOptions {
  /** Whether the popup is currently shown. */
  show?: boolean;
  /**
   * Called when the user tries to close the popup, by clicking outside it or on
   * its `X`. Set `show` to `false` here, or the popup stays open.
   */
  onHide?: () => void;
}

/** The element whose interaction fired an event. */
export type Trigger = {
  /** ID of the element or field that fired the event. */
  id: string;
  /** @internal */
  _servarId?: string;
  // Other servars changed by the same interaction, e.g. the city/state/country
  // an address autocomplete fills alongside the address line.
  /** @internal */
  _relatedServarIds?: string[];
  /** Text shown on the element, e.g. a button's label. */
  text?: string;
  /**
   * Kind of element. In `onChange`, `'addressSelect'` means the user picked an
   * address autocomplete option rather than typing.
   */
  type:
    | 'button'
    | 'text'
    | 'field'
    | 'addressSelect'
    | 'table'
    | 'tab'
    | 'progress_bar';
  /** Which repetition of a repeating element fired the event, 0-indexed. `0` if the element doesn't repeat. */
  repeatIndex: number;
  // Table-specific fields
  /** Table clicks: index of the clicked row. */
  rowIndex?: number;
  /** Table clicks: label of the row action clicked, if any. */
  action?: string;
  /** Table clicks: the clicked row's values, keyed by column name. */
  rowData?: Record<string, any>;
  // Set for data-cell clicks; absent for row-level/action clicks
  /** Table cell clicks: index of the clicked column. */
  columnIndex?: number;
  /** Table cell clicks: key of the clicked column. */
  columnKey?: string;
  /** Table cell clicks: name of the clicked column. */
  columnName?: string;
  // Tab/stepper-specific fields
  /** Tab and stepper clicks: index of the clicked entry. */
  entryIndex?: number;
};

/**
 * Submitted field data keyed by field ID, e.g.
 * `{ age: { displayText: 'How old are you?', type: 'integer_field', value: 21 } }`.
 */
export type FieldData = {
  [fieldKey: string]: {
    displayText: string;
    type: string;
    value: FeatheryFieldTypes;
  };
};

/**
 * Form state and functions for one rendered form. Event handlers receive it as
 * their argument, `contextRef` points at it, `renderAt` returns it, and advanced
 * logic rules in the dashboard see the same object.
 *
 * @remarks
 * Each event handler adds its own properties on top of these, such as
 * `submitFields` in `onSubmit` or `trigger` in `onChange`. See the event handler
 * props of {@link Form}.
 *
 * @example
 * ```tsx
 * import { useRef } from 'react';
 * import { init, Form, FormContext } from '@feathery/react';
 *
 * init('<SDKKey>');
 *
 * function App() {
 *   const context = useRef<FormContext>(null);
 *   const skipAhead = () => context.current?.goToStep('Pricing');
 *
 *   return (
 *     <>
 *       <button onClick={skipAhead}>Skip to pricing</button>
 *       <Form formId='aBcDeF' contextRef={context} />
 *     </>
 *   );
 * }
 * ```
 *
 * @category Events & context
 */
export type FormContext = ReturnType<typeof getFormContext>;

/** Context passed to `onChange`. */
export interface ContextOnChange extends FormContext {
  /** The field whose value changed. */
  trigger: Trigger;
  /**
   * Third-party data for the change. When `trigger.type` is `'addressSelect'`, holds
   * the Google Places ID (`id`), the address components and its latitude/longitude.
   */
  integrationData: Record<string, any>;
  /** Which item of a multi-value field changed, 0-indexed. `-1` if an item was removed. */
  valueRepeatIndex: number;
}

type ActionData = Record<string, any> & {
  type: string;
};
/** Context passed to `onAction`. */
export interface ContextOnAction extends FormContext {
  /** The element whose actions are running. */
  trigger: Trigger;
  /** @deprecated Use `actionData`. Types of the actions being run. */
  actions: string[];
  /** The element's actions, as configured in the dashboard. Each has at least a `type`. */
  actionData: ActionData[];
}

// Toolbar buttons on the Generate Documents review screen. `draft` is
// DocuSign's Create Draft (a sign that is saved, not sent); `print` is a
// download sent to the print dialog; `fill` is the lone Continue an
// unconfigured toolbar shows.
export type DocumentReviewAction =
  | 'sign'
  | 'draft'
  | 'download'
  | 'print'
  | 'save'
  | 'fill';

/** What happened on the Generate Documents review screen. */
export type DocumentReviewTrigger = {
  /**
   * The Generate Documents button (or document-editor container) behind the
   * review screen, or '' when a logic rule opened it via
   * feathery.generateDocuments.
   */
  id: string;
  /** Always `'document_review'`. */
  type: 'document_review';
  /**
   * The toolbar button pressed. `'sign'` is Sign, or "Send for signature" when
   * the button reads that; `'draft'` is DocuSign's Create Draft; `'print'` is a
   * download sent to the print dialog; `'fill'` is Continue.
   */
  action: DocumentReviewAction;
  /**
   * Envelopes the action finalized, in review order.
   */
  envelopeIds: string[];
  /**
   * The action's document sources: template ids, or source objects such as
   * the Quik item.
   */
  documentIds: (string | Record<string, any>)[];
  /**
   * Generated file URLs when the action produced files (download / print / save).
   */
  files?: string[];
  /**
   * DocuSign envelope id when the action sent (or drafted) through DocuSign.
   */
  docusignEnvelopeId?: string;
};

/** Context passed to `onDocumentReview`. */
export interface ContextOnDocumentReview extends FormContext {
  /** The review screen action that completed and the envelopes it finalized. */
  trigger: DocumentReviewTrigger;
}

/** Context passed to `onSubmit`. */
export interface ContextOnSubmit extends FormContext {
  // Need to figure out how to better convey the possible Plaid information in submitFields
  /** The fields the user just submitted on this step, excluding fields hidden by conditional rules. */
  submitFields: FieldData;
  /** The element that submitted the step, e.g. the button clicked. */
  trigger: Trigger;
}

/** Context passed to `onError`. */
export interface ContextOnError extends FormContext {
  /** The element that triggered the error. */
  trigger: Trigger;
  /** ID of the field with the error. */
  errorFieldId: string;
  /** Type of the field with the error. */
  errorFieldType: string;
  /** The error message. */
  errorMessage: string;
}

/** Context passed to `onView`. */
export interface ContextOnView extends FormContext {
  /** Which element listed in `onViewElements` entered or left the viewport. */
  visibilityStatus: { elementId: string; isVisible: boolean };
}

export interface PositionedElement {
  position: number[];
}

export interface Subgrid extends PositionedElement {
  id: string;
  repeated: boolean;
}

export interface ToolRuleParameter {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'file';
  description?: string;
  required?: boolean;
}

interface LogicRuleBase {
  id: string;
  name: string;
  trigger_event: string;
  steps: string[];
  elements: string[];
  enabled: boolean;
  valid: boolean;
  metadata?: {
    tool?: { parameters?: ToolRuleParameter[] };
    after_click?: boolean;
  };
}
// the server_side code is not exposed to the form
export type ServerSideLogicRule = LogicRuleBase & {
  server_side: true;
};
export type ClientSideLogicRule = LogicRuleBase & {
  server_side: false;
  code: string;
};
export type LogicRule = ServerSideLogicRule | ClientSideLogicRule;
