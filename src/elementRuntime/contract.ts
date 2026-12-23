import type { ReactNode, Ref } from 'react';

// ---- What an author can declare -------------------------------------------

export type Kind = 'field' | 'action' | 'display' | 'container';
export type ValueType = 'string' | 'number' | 'boolean' | 'list' | 'object';
export type StyleGroup =
  | 'text'
  | 'fill'
  | 'border'
  | 'spacing'
  | 'shadow'
  | 'size';
export type Row = Record<string, any>;

type PropertyBase = {
  label: string;
  /** Rules may set this at runtime. Every property is readable. */
  writable?: boolean;
  /** Only show the control when these other properties have these values. */
  showWhen?: Record<string, unknown>;
};

export type PropertyDef =
  | (PropertyBase & { control: 'text' | 'longText'; default?: string })
  | (PropertyBase & {
      control: 'number';
      default?: number | null;
      min?: number;
      max?: number;
    })
  | (PropertyBase & { control: 'toggle'; default?: boolean })
  | (PropertyBase & {
      control: 'select';
      options: readonly string[];
      default?: string;
    })
  | (PropertyBase & { control: 'image'; default?: string | null })
  | (PropertyBase & {
      control: 'dataSource';
      item: Record<string, 'string' | 'number'>;
    });

export type PartDef = {
  label?: string;
  styles: readonly StyleGroup[];
  states?: readonly string[];
};
export type SlotDef = {
  label: string;
  /** Name of a dataSource property: the slot is rendered once per item. */
  each?: string;
  layout?: 'row' | 'column';
};
export type EventDef = { label: string; payload?: Record<string, string> };
export type ActionDef<S> = { label: string; run: (state: S) => Partial<S> };

// ---- What render() receives, inferred from the declaration ------------------

export type ValueOf<V> = V extends 'string'
  ? string
  : V extends 'number'
  ? number
  : V extends 'boolean'
  ? boolean
  : V extends 'list'
  ? unknown[]
  : V extends 'object'
  ? Record<string, unknown>
  : never;

type ItemOf<I> = Row & {
  [K in keyof I]: I[K] extends 'number' ? number : string;
};

export type PropertyValue<P> = P extends { control: 'number'; default: null }
  ? number | null
  : P extends { control: 'number' }
  ? number
  : P extends { control: 'toggle' }
  ? boolean
  : P extends { control: 'select'; options: readonly (infer O)[] }
  ? O
  : P extends { control: 'image' }
  ? string | null
  : P extends { control: 'dataSource'; item: infer I }
  ? { rows: ItemOf<I>[]; loading: boolean }
  : string;

export type Props<P> = { [K in keyof P]: PropertyValue<P[K]> };
export type SlotScope = { item?: Row; index?: number };
export type PartAttrs = Record<string, string | undefined>;

export interface ElementField {
  id: string;
  label: string;
  required: boolean;
  disabled: boolean;
  error: string | null;
  help?: string;
}

export interface RenderArgs<V, P, S, A, E, Sl, Pa> {
  value: ValueOf<V> | null;
  setValue: (value: ValueOf<V> | null) => void;
  properties: Props<P>;
  /** Platform-owned field facts. The label and error are drawn for you. */
  field: ElementField;
  state: S;
  actions: { [K in keyof A]: () => void };
  slots: { [K in keyof Sl]: (scope?: SlotScope) => ReactNode };
  parts: { [K in keyof Pa]: (states?: Record<string, boolean>) => PartAttrs };
  emit: (event: keyof E & string, payload?: Record<string, unknown>) => void;
  /** Core click: run() fires rules, pending is true while they run. */
  click: { run: () => void; pending: boolean };
  mode: 'edit' | 'live';
}

export interface ElementDef<V, P, S, A, E, Sl, Pa> {
  key: string;
  name: string;
  kind: Kind;
  /** Set false to draw your own label and error. */
  chrome?: boolean;
  /** Plain CSS written against [data-part] selectors. Scoped by the platform. */
  css?: string;
  value?: V;
  properties?: P;
  state?: S;
  actions?: A;
  events?: E;
  slots?: Sl;
  parts?: Pa;
  isEmpty?: (value: ValueOf<V> | null) => boolean;
  validate?: (
    value: ValueOf<V>,
    ctx: { properties: Props<P> }
  ) => string | null;
  format?: (value: ValueOf<V>, ctx: { properties: Props<P> }) => string;
  render: (args: RenderArgs<V, P, S, A, E, Sl, Pa>) => ReactNode;
}

// ---- What the platform works with (types erased) ---------------------------

/** The default export of a built element module: what defineElement returns. */
export interface LoadedElement {
  key: string;
  name: string;
  kind: Kind;
  chrome: boolean;
  css: string;
  value?: ValueType;
  properties: Record<string, PropertyDef>;
  state: Record<string, any>;
  actions: Record<string, ActionDef<any>>;
  events: Record<string, EventDef>;
  slots: Record<string, SlotDef>;
  parts: Record<string, PartDef>;
  isEmpty?: (value: any) => boolean;
  validate?: (value: any, ctx: { properties: any }) => string | null;
  format?: (value: any, ctx: { properties: any }) => string;
  render: (args: any) => ReactNode;
}

/** Everything declarative from a definition, as serialised by the build. */
export interface ElementManifest {
  contract: 1;
  key: string;
  name: string;
  kind: Kind;
  value: ValueType | null;
  chrome: boolean;
  css: string;
  properties: Record<string, PropertyDef>;
  parts: Record<
    string,
    { label?: string; styles: StyleGroup[]; states?: string[] }
  >;
  slots: Record<
    string,
    { label: string; each?: string; layout?: 'row' | 'column' }
  >;
  events: Record<string, { label: string; payload?: Record<string, string> }>;
  actions: Record<string, { label: string }>;
  state: Record<string, unknown>;
}

/** part -> state ('base' for none) -> css property (kebab-case) -> css value */
export type PartStyles = Record<string, Record<string, Record<string, string>>>;

export type DataSourceValue =
  | { source: 'static'; rows: Row[] }
  | { source: 'field'; field_key: string };

export type DataSourceRows = { rows: Row[]; loading: boolean };

/** An entry of a step's `element_instances` array. */
export interface ElementInstanceData {
  id: string;
  position: number[];
  styles: Record<string, any>;
  mobile_styles: Record<string, any>;
  hide_ifs?: any[];
  show_logic?: boolean;
  key: string;
  definition_id: string;
  definition_key: string;
  version: number;
  properties: Record<string, unknown>;
  part_styles: PartStyles;
  actions: unknown[];
  servar: null | {
    id: string;
    key: string;
    name: string;
    type: 'custom';
    required: boolean;
    metadata: { element: true; [k: string]: unknown };
  };
}

/** An entry of the panel payload's top-level `element_definitions` map. */
export interface ElementDefinitionEntry {
  definition_id: string;
  key: string;
  version: number;
  manifest: ElementManifest;
  artifact_url: string;
  hash: string;
}

export interface ElementHostHandle {
  runAction(name: string): void;
  getState(): Record<string, unknown>;
}

export interface ElementHostInstance {
  id: string;
  key: string;
  definitionKey: string;
  /** Scopes the definition's CSS; two orgs' definitions can share a key. */
  definitionId?: string;
  version: number | string;
  properties: Record<string, unknown>;
  partStyles?: PartStyles;
}

export interface ElementHostProps {
  /** The module's default export. */
  element: LoadedElement;
  instance: ElementHostInstance;
  mode: 'edit' | 'live';
  value?: unknown;
  onChange?: (value: unknown) => void;
  field?: ElementField;
  slots?: Record<string, (scope?: SlotScope) => ReactNode>;
  onEmit?: (event: string, payload?: Record<string, unknown>) => void;
  /** click.run */
  onClick?: () => void | Promise<void>;
  /** Rule overrides resolved by the caller, merged over saved properties. */
  propertyOverrides?: Record<string, unknown>;
  /** Data-source rows resolved by the caller, by property name. */
  dataSources?: Record<string, DataSourceRows>;
  /** Imperative handle for rules: ref.current.runAction(name), getState(). */
  hostRef?: Ref<ElementHostHandle>;
  /** Fills {{variables}} in string properties. Defaults to leaving them. */
  resolveText?: (text: string) => string;
  /** Called when the element's render throws. */
  onError?: (error: Error) => void;
}

// ---- Sandboxed frame protocol ----------------------------------------------

export type ElementFrameSource = { artifactUrl: string } | { code: string };

export interface ElementFrameRenderMessage {
  type: 'feathery-element:render';
  source: ElementFrameSource;
  instance: ElementHostInstance;
  mode: 'edit' | 'live';
  value?: unknown;
  field?: ElementField;
  dataSources?: Record<string, DataSourceRows>;
}

export type ElementFrameMessage =
  | ElementFrameRenderMessage
  | { type: 'feathery-element:ready' }
  | { type: 'feathery-element:size'; width: number; height: number }
  | { type: 'feathery-element:error'; message: string }
  | {
      type: 'feathery-element:event';
      event: string;
      payload?: Record<string, unknown>;
    }
  | { type: 'feathery-element:value'; value: unknown };
