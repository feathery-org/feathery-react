import React, {
  Component,
  ReactNode,
  useEffect,
  useId,
  useImperativeHandle,
  useInsertionEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import type {
  ElementField,
  ElementHostProps,
  LoadedElement,
  PartAttrs,
  SlotScope
} from './contract';
import { resolveProperties } from './resolve';
import { acquireDefinitionStyles, compilePartStyles } from './styles';
import { getCspNonce } from '../utils/csp';

function mapKeys<T>(
  source: Record<string, unknown> | undefined,
  make: (key: string) => T
): Record<string, T> {
  const result: Record<string, T> = {};
  Object.keys(source ?? {}).forEach((key) => {
    result[key] = make(key);
  });
  return result;
}

function partAttrs(
  part: string,
  states: Record<string, boolean> = {}
): PartAttrs {
  const attrs: PartAttrs = { 'data-part': part };
  Object.entries(states).forEach(([name, on]) => {
    if (on) attrs[`data-${name}`] = '';
  });
  return attrs;
}

// Author render() may use hooks, so each loaded module gets its own component
// identity: swapping the module remounts instead of mixing two hook lists.
const elementIds = new WeakMap<object, number>();
let nextElementId = 1;
function elementIdentity(element: LoadedElement): number {
  let id = elementIds.get(element);
  if (!id) {
    id = nextElementId++;
    elementIds.set(element, id);
  }
  return id;
}

function AuthorRender({
  element,
  args
}: {
  element: LoadedElement;
  args: any;
}) {
  return <>{element.render(args)}</>;
}

const RENDER_FAILED_MESSAGE = 'This part of the form could not be displayed.';

interface BoundaryProps {
  element: LoadedElement;
  /** Live forms show end users a generic message, not the exception. */
  live: boolean;
  onError?: (error: Error) => void;
  children: ReactNode;
}
interface BoundaryState {
  error: Error | null;
  element: LoadedElement;
}

class ElementErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, element: this.props.element };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState) {
    // A new module (e.g. a rebuilt draft) gets a fresh attempt
    if (props.element !== state.element)
      return { error: null, element: props.element };
    return null;
  }

  componentDidCatch(error: Error) {
    console.error(
      `Feathery: element "${this.props.element.key}" failed to render`,
      error
    );
    this.props.onError?.(error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        role='alert'
        data-element-error=''
        style={{
          padding: '6px 8px',
          border: '1px solid #e0b4b4',
          borderRadius: 4,
          background: '#fff6f6',
          color: '#9f3a38',
          font: '12px/1.4 sans-serif',
          overflowWrap: 'anywhere'
        }}
      >
        {this.props.live
          ? RENDER_FAILED_MESSAGE
          : `${this.props.element.name || 'Element'} failed to render: ${
              error.message
            }`}
      </div>
    );
  }
}

interface ChromeProps {
  field: ElementField;
  children: ReactNode;
}

/** The label, help text and error every field gets from the platform. */
function FieldChrome({ field, children }: ChromeProps) {
  const errorId = useId();
  return (
    // The form scrolls to and announces the first [data-feathery-error-id]
    <div
      data-chrome=''
      {...(field.error && { 'data-feathery-error-id': errorId })}
    >
      {field.label && (
        <label htmlFor={field.id} data-part='label'>
          {field.label}
          {field.required && <span data-required=''> *</span>}
        </label>
      )}
      {field.help && <p data-help=''>{field.help}</p>}
      {children}
      {field.error && (
        <p
          id={errorId}
          role='alert'
          data-part='error'
          data-feathery-error-label={field.label}
        >
          {field.error}
        </p>
      )}
    </div>
  );
}

function ElementBody(props: ElementHostProps) {
  const { element, instance, mode, hostRef } = props;
  const live = mode === 'live';
  const [state, setState] = useState<Record<string, unknown>>(
    () => element.state ?? {}
  );
  const stateRef = useRef(state);
  stateRef.current = state;
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const runAction = (name: string) => {
    const action = element.actions?.[name];
    if (!action) return;
    setState((current) => ({ ...current, ...action.run(current) }));
  };
  const runActionRef = useRef(runAction);
  runActionRef.current = runAction;
  useImperativeHandle(
    hostRef,
    () => ({
      runAction: (name: string) => runActionRef.current(name),
      getState: () => stateRef.current
    }),
    []
  );

  const field: ElementField = props.field ?? {
    id: `el-${instance.id}`,
    label: '',
    required: false,
    disabled: false,
    error: null
  };

  const args = {
    value: props.value ?? null,
    setValue: (value: unknown) => props.onChange?.(value),
    properties: resolveProperties(element, instance.properties, {
      overrides: props.propertyOverrides,
      dataSources: props.dataSources,
      resolveText: props.resolveText
    }),
    field,
    state,
    actions: mapKeys(element.actions, (name) => () => runAction(name)),
    slots: mapKeys(
      element.slots,
      (name) => (scope?: SlotScope) => props.slots?.[name]?.(scope) ?? null
    ),
    parts: mapKeys(
      element.parts,
      (part) => (states?: Record<string, boolean>) => partAttrs(part, states)
    ),
    emit: (event: string, payload?: Record<string, unknown>) => {
      if (live) props.onEmit?.(event, payload);
    },
    click: {
      pending,
      run: () => {
        if (!live || !props.onClick || pending) return;
        setPending(true);
        Promise.resolve()
          .then(props.onClick)
          .catch(() => {
            // The click pipeline reports its own errors
          })
          .then(() => {
            if (mounted.current) setPending(false);
          });
      }
    },
    mode
  };

  const body = (
    <AuthorRender
      key={elementIdentity(element)}
      element={element}
      args={args}
    />
  );
  if (element.kind !== 'field' || element.chrome === false) return body;
  return <FieldChrome field={field}>{body}</FieldChrome>;
}

/** Pure renderer for one element instance: no Form, no network. */
export function ElementHost(props: ElementHostProps) {
  const { element, instance, mode } = props;
  const { id, definitionKey, version, partStyles } = instance;
  const styleScope = instance.definitionId ?? definitionKey;

  // Before layout, so the element never paints unstyled
  useInsertionEffect(
    () => acquireDefinitionStyles(styleScope, version, element.css),
    [styleScope, version, element.css]
  );
  const instanceCss = useMemo(
    () => compilePartStyles(id, partStyles),
    [id, partStyles]
  );

  return (
    <div
      data-el={id}
      data-element={`${styleScope}@${version}`}
      data-mode={mode}
    >
      {instanceCss && (
        // compilePartStyles only emits vetted names and values. Set as HTML so
        // server rendering does not escape the quotes in the selectors.
        <style
          nonce={getCspNonce() || undefined}
          dangerouslySetInnerHTML={{ __html: instanceCss }}
        />
      )}
      <ElementErrorBoundary
        element={element}
        live={mode === 'live'}
        onError={props.onError}
      >
        <ElementBody {...props} />
      </ElementErrorBoundary>
    </div>
  );
}
