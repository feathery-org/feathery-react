import React, { forwardRef, Suspense } from 'react';
import type { StyledContainerProps } from '../Form/grid/StyledContainer';
import type { DocxEditorProps } from '../elements/components/DocxEditor';
import type {
  FormToolAction,
  FormToolHandlerDeps
} from '../robin/frontendToolBridge/handlers';

const LazyLoginFormImpl = React.lazy(() => import('../auth/LoginForm'));
export const LoginForm: React.ComponentType<any> = (props) => (
  <Suspense fallback={null}>
    <LazyLoginFormImpl {...props} />
  </Suspense>
);

const LazyDocxEditorImpl = React.lazy(
  () => import('../elements/components/DocxEditor')
);
export const DocxEditor: React.FC<DocxEditorProps> = (props) => (
  <Suspense fallback={null}>
    <LazyDocxEditorImpl {...props} />
  </Suspense>
);

const LazyStyledContainerImpl = React.lazy(() =>
  import('../Form/grid/StyledContainer').then((m) => ({
    default: m.StyledContainer as any
  }))
);
const LazyStyledContainerAny = LazyStyledContainerImpl as any;
export const StyledContainer = forwardRef<HTMLDivElement, StyledContainerProps>(
  (props, ref) => (
    <Suspense fallback={null}>
      <LazyStyledContainerAny {...props} ref={ref} />
    </Suspense>
  )
);

const ELEMENT_KEYS = [
  'ImageElement',
  'VideoElement',
  'TextElement',
  'ButtonElement',
  'ProgressBarElement',
  'TableElement',
  'TabsElement',
  'AddressLine1',
  'AudioRecordingField',
  'ButtonGroupField',
  'CheckboxField',
  'CheckboxGroupField',
  'ColorPickerField',
  'CustomField',
  'DateSelectorField',
  'DropdownField',
  'DropdownMultiField',
  'FileUploadField',
  'MatrixField',
  'PasswordField',
  'PaymentMethodField',
  'PhoneField',
  'PinInputField',
  'QRScanner',
  'RadioButtonGroupField',
  'RatingField',
  'SignatureField',
  'SliderField',
  'TextField',
  'TextArea'
] as const;

/**
 * Lazy Elements map on the root entry so referencing Feathery.Elements or
 * importing from `@feathery/react` never pulls element bundles into Stage 1.
 * For synchronous builder usage, import from `@feathery/react/elements`.
 */
export const Elements: Record<
  string,
  React.ComponentType<any>
> = Object.fromEntries(
  ELEMENT_KEYS.map((key) => {
    const LazyEl = React.lazy(() =>
      import('../elements').then((m) => ({
        default: (m.default as any)[key]
      }))
    );
    const Wrapped = (props: any) => (
      <Suspense fallback={null}>
        <LazyEl {...props} />
      </Suspense>
    );
    return [key, Wrapped];
  })
);

const ROBIN_ACTION_META: Array<[string, boolean]> = [
  ['get_form_state', false],
  ['set_field_values', true],
  ['navigate_to_step', true],
  ['click_element', true],
  ['run_logic_rule', true],
  ['get_table_rows', false],
  ['set_table_cells', true],
  ['add_table_row', true],
  ['delete_table_row', true],
  ['trigger_table_action', true],
  ['set_table_findings', true],
  ['focus_table_cell', true],
  ['get_table_issues', false],
  ['get_table_pending_edits', false],
  ['save_table_edits', true],
  ['get_hub_table_scopes', false],
  ['document_outline', false],
  ['document_read', false],
  ['document_find', false],
  ['document_write', true],
  ['document_resolve', true]
];

/**
 * Lazy backwards-compatible wrapper around Robin's tool bridge.
 * Prefer importing directly from `@feathery/react/robin`.
 */
export function createFormToolActions(
  deps: FormToolHandlerDeps
): Record<string, FormToolAction> {
  let loaded: Promise<Record<string, FormToolAction>> | null = null;
  const ensure = () => {
    if (!loaded) {
      loaded = import('../robin/frontendToolBridge/handlers').then((m) =>
        m.createFormToolActions(deps)
      );
    }
    return loaded;
  };
  return Object.fromEntries(
    ROBIN_ACTION_META.map(([name, render]) => [
      name,
      {
        render,
        run: async (payload: Record<string, unknown>) => {
          const actions = await ensure();
          return actions[name].run(payload);
        }
      }
    ])
  );
}
