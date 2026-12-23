import { FeatheryFieldTypes } from '../utils/init';
import { getFormContext } from '../utils/formContext';

export interface ElementProps {
  [fieldId: string]: {
    [propName: string]: string;
  };
}

export interface PopupOptions {
  show?: boolean;
  onHide?: () => void;
}

export type Trigger = {
  id: string;
  _servarId?: string;
  // Other servars changed by the same interaction, e.g. the city/state/country
  // an address autocomplete fills alongside the address line.
  _relatedServarIds?: string[];
  // The table whose cell edit fired a change, so a rule bound to the table
  // runs for a column no form field element backs (a hidden field).
  _elementId?: string;
  // Table cell edits only: every edited row of the column, `repeatIndex` first.
  rowIndices?: number[];
  text?: string;
  type:
    | 'button'
    | 'text'
    | 'field'
    | 'addressSelect'
    | 'table'
    | 'tab'
    | 'progress_bar';
  repeatIndex: number;
  // Table-specific fields
  rowIndex?: number;
  action?: string;
  rowData?: Record<string, any>;
  // Set for data-cell clicks; absent for row-level/action clicks
  columnIndex?: number;
  columnKey?: string;
  columnName?: string;
  // Tab/stepper-specific fields
  entryIndex?: number;
};

export type FieldData = {
  [fieldKey: string]: {
    displayText: string;
    type: string;
    value: FeatheryFieldTypes;
  };
};

export type FormContext = ReturnType<typeof getFormContext>;

export interface ContextOnChange extends FormContext {
  trigger: Trigger;
  integrationData: Record<string, any>;
  valueRepeatIndex: number;
}

type ActionData = Record<string, any> & {
  type: string;
};
export interface ContextOnAction extends FormContext {
  trigger: Trigger;
  actions: string[];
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

export type DocumentReviewTrigger = {
  // The Generate Documents button (or document-editor container) behind the
  // review screen, or '' when a logic rule opened it via
  // feathery.generateDocuments.
  id: string;
  type: 'document_review';
  action: DocumentReviewAction;
  // Envelopes the action finalized, in review order.
  envelopeIds: string[];
  // The action's document sources: template ids, or source objects such as
  // the Quik item.
  documentIds: (string | Record<string, any>)[];
  // Generated file URLs when the action produced files (download / print /
  // save).
  files?: string[];
  // DocuSign envelope id when the action sent (or drafted) through DocuSign.
  docusignEnvelopeId?: string;
};

export interface ContextOnDocumentReview extends FormContext {
  trigger: DocumentReviewTrigger;
}

export interface ContextOnSubmit extends FormContext {
  // Need to figure out how to better convey the possible Plaid information in submitFields
  submitFields: FieldData;
  trigger: Trigger;
}

export interface ContextOnError extends FormContext {
  trigger: Trigger;
  errorFieldId: string;
  errorFieldType: string;
  errorMessage: string;
}

export interface ContextOnView extends FormContext {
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
