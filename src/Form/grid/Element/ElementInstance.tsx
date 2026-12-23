import React, {
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react';
import debounce from 'lodash.debounce';
import { InView } from 'react-intersection-observer';
import type {
  ElementDefinitionEntry,
  ElementHostHandle,
  LoadedElement,
  SlotScope
} from '../../../elementRuntime/contract';
import { ElementHost } from '../../../elementRuntime/ElementHost';
import {
  getLoadedDefinition,
  loadDefinition
} from '../../../elementRuntime/loader';
import { resolveDataSources } from '../../../elementRuntime/resolve';
import {
  getOverridesRevision,
  getPropertyOverrides,
  setInstanceHandle,
  subscribeOverrides
} from '../../../elementRuntime/formInstances';
import {
  replaceScopeVariables,
  SlotScopeContext
} from '../../../elementRuntime/slotScope';
import { replaceTextVariables } from '../../../elements/components/TextNodes';
import { fieldValues, initState } from '../../../utils/init';
import { getInlineError, isFieldActuallyRequired } from './utils/utils';

const CHANGE_RULE_DEBOUNCE_MS = 500;
const PLACEHOLDER_HEIGHT_PX = 40;
const LOAD_FAILED_MESSAGE = 'This part of the form could not be loaded.';
const RETRY_LABEL = 'Try again';

type Definitions = Record<string, ElementDefinitionEntry> | undefined;

const definitionFor = (definitions: Definitions, instance: any) =>
  definitions?.[`${instance.definition_id}:${instance.version}`];

/** Starts loading the artifacts a step's element instances need. */
export function preloadStepElements(step: any, definitions: Definitions): void {
  (step?.element_instances ?? []).forEach((instance: any) => {
    const definition = definitionFor(definitions, instance);
    // The instance reports a failed load itself when it renders
    if (definition) loadDefinition(definition.artifact_url).catch(() => {});
  });
}

function useLoadedElement(artifactUrl: string | undefined) {
  const [, setSettled] = useState(0);
  const [retries, setRetries] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const renderedLoaded = useRef(false);
  useEffect(() => {
    if (!artifactUrl) return;
    if (getLoadedDefinition(artifactUrl)) {
      // A preload settled between the render and this effect: repaint
      if (!renderedLoaded.current) setSettled((count) => count + 1);
      return;
    }
    let current = true;
    loadDefinition(artifactUrl)
      .then(() => {
        if (!current) return;
        setFailedUrl(null);
        setSettled((count) => count + 1);
      })
      .catch((e: unknown) => {
        console.warn('Feathery: element failed to load', artifactUrl, e);
        if (current) setFailedUrl(artifactUrl);
      });
    return () => {
      current = false;
    };
  }, [artifactUrl, retries]);
  const element: LoadedElement | undefined = artifactUrl
    ? getLoadedDefinition(artifactUrl)
    : undefined;
  renderedLoaded.current = Boolean(element);
  const retry = useCallback(() => {
    setFailedUrl(null);
    setRetries((count) => count + 1);
  }, []);
  return { element, failed: failedUrl === artifactUrl && !element, retry };
}

const placeholderStyle = {
  width: '100%',
  minHeight: PLACEHOLDER_HEIGHT_PX,
  borderRadius: 4,
  background: 'rgba(0, 0, 0, 0.06)',
  font: '12px/1.4 sans-serif',
  color: '#9f3a38',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  boxSizing: 'border-box'
} as const;

interface PlaceholderProps {
  /** Shown with a retry button when the artifact could not be loaded. */
  onRetry?: () => void;
  /** A blocked required check has to be visible even without the element. */
  error?: string | null;
}

const Placeholder = ({ onRetry, error }: PlaceholderProps) => (
  <div style={{ width: '100%' }}>
    <div
      data-element-placeholder=''
      role={onRetry ? 'alert' : undefined}
      aria-busy={onRetry ? undefined : true}
      style={{ ...placeholderStyle, padding: onRetry ? '6px 8px' : 0 }}
    >
      {onRetry && (
        <>
          <span>{LOAD_FAILED_MESSAGE}</span>
          <button type='button' onClick={onRetry} style={{ font: 'inherit' }}>
            {RETRY_LABEL}
          </button>
        </>
      )}
    </div>
    {error && (
      <span
        role='alert'
        style={{ color: '#9f3a38', font: '12px/1.4 sans-serif' }}
      >
        {error}
      </span>
    )}
  </div>
);

interface ElementInstanceProps {
  /** The `element_instances` entry, as a grid node. */
  node: any;
  form: any;
  slots?: Record<string, (scope?: SlotScope) => ReactNode>;
  /** Set when a rule runs on this element coming into view. */
  onView?: (inView: boolean) => void;
}

/** Binds one element instance on a step to the form: value, errors, rules. */
const ElementInstance = ({
  node,
  form,
  slots,
  onView
}: ElementInstanceProps) => {
  const formUuid: string = form.formInstanceId ?? '';
  // Thumbnails render the grid without a live form behind it
  const interactive = Boolean(formUuid);
  const definition = definitionFor(form.elementDefinitions, node);
  const { element, failed, retry } = useLoadedElement(definition?.artifact_url);
  const scope = useContext(SlotScopeContext);
  useSyncExternalStore(
    subscribeOverrides,
    getOverridesRevision,
    getOverridesRevision
  );

  const hostRef = useCallback(
    (handle: ElementHostHandle | null) => {
      if (interactive) setInstanceHandle(formUuid, node.id, handle);
    },
    [formUuid, node.id]
  );

  const servar = node.servar;
  const runChangeRules = useRef<() => void>(() => {});
  runChangeRules.current = servar
    ? form.fieldOnChange({
        fieldID: node.id,
        fieldKey: servar.key,
        servarId: servar.id,
        elementRepeatIndex: 0
      })
    : () => {};
  const debouncedChangeRules = useMemo(
    () => debounce(() => runChangeRules.current(), CHANGE_RULE_DEBOUNCE_MS),
    []
  );

  const inlineError = servar
    ? getInlineError(node, form.inlineErrors ?? {}) || null
    : null;
  // A missing definition cannot load either: the pinned version is unavailable
  if (failed || !definition)
    return (
      <Placeholder
        onRetry={definition ? retry : undefined}
        error={inlineError}
      />
    );
  if (!element) return <Placeholder error={inlineError} />;

  const readOnly =
    form.formSettings?.readOnly ||
    initState.collaboratorReview === 'readOnly' ||
    node.field_disabled;
  const overrides = getPropertyOverrides(formUuid, node.id);

  const host = (
    <ElementHost
      element={element}
      instance={{
        id: node.id,
        key: node.key,
        definitionKey: definition.key,
        definitionId: definition.definition_id,
        version: node.version,
        properties: node.properties ?? {},
        partStyles: node.part_styles
      }}
      mode={interactive ? 'live' : 'edit'}
      value={servar ? fieldValues[servar.key] ?? null : undefined}
      onChange={(value) => {
        if (!servar || readOnly) return;
        const changed = form.changeValue(value, node, null);
        if (changed) debouncedChangeRules();
      }}
      field={
        servar
          ? {
              id: servar.key,
              label: servar.name ?? '',
              required: isFieldActuallyRequired(node, form.activeStep),
              disabled: Boolean(readOnly),
              error: inlineError
            }
          : undefined
      }
      slots={slots}
      onEmit={(event, payload) => form.elementOnEmit?.(node, event, payload)}
      onClick={() =>
        form.runElementActions({
          actions: node.actions ?? [],
          element: node,
          elementType: 'element'
        })
      }
      propertyOverrides={overrides}
      dataSources={resolveDataSources(
        element,
        { ...node.properties, ...overrides },
        fieldValues
      )}
      resolveText={(text) =>
        replaceTextVariables(
          replaceScopeVariables(text, scope),
          node.repeat,
          true
        )
      }
      hostRef={hostRef}
    />
  );
  return onView ? <InView onChange={onView}>{host}</InView> : host;
};

export default ElementInstance;
