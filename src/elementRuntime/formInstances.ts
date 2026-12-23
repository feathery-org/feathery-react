import type { ElementDefinitionEntry, ElementHostHandle } from './contract';
import { resolveProperties } from './resolve';

// What a form holds for each element instance outside React: the property
// overrides its rules set, and the mounted host's handle. Kept at form level,
// keyed by instance id, so a rule can reach an instance that has not rendered
// yet (e.g. on step load) and overrides last for the page session.
interface InstanceRuntime {
  overrides: Record<string, unknown>;
  handle: ElementHostHandle | null;
  // Actions a rule ran before the instance mounted
  pendingActions: string[];
}

const forms: Record<string, Record<string, InstanceRuntime>> = {};
const listeners = new Set<() => void>();
let revision = 0;
const NO_OVERRIDES: Record<string, unknown> = {};

function runtime(formUuid: string, instanceId: string): InstanceRuntime {
  const instances = (forms[formUuid] ??= {});
  return (instances[instanceId] ??= {
    overrides: {},
    handle: null,
    pendingActions: []
  });
}

export function getPropertyOverrides(
  formUuid: string,
  instanceId: string
): Record<string, unknown> {
  return forms[formUuid]?.[instanceId]?.overrides ?? NO_OVERRIDES;
}

export function setPropertyOverride(
  formUuid: string,
  instanceId: string,
  name: string,
  value: unknown
): void {
  const instance = runtime(formUuid, instanceId);
  instance.overrides = { ...instance.overrides, [name]: value };
  revision += 1;
  listeners.forEach((listener) => listener());
}

export function setInstanceHandle(
  formUuid: string,
  instanceId: string,
  handle: ElementHostHandle | null
): void {
  const instance = runtime(formUuid, instanceId);
  instance.handle = handle;
  if (!handle) return;
  instance.pendingActions.splice(0).forEach((name) => handle.runAction(name));
}

export function runInstanceAction(
  formUuid: string,
  instanceId: string,
  name: string
): void {
  const instance = runtime(formUuid, instanceId);
  if (instance.handle) instance.handle.runAction(name);
  else instance.pendingActions.push(name);
}

export function getInstanceState(
  formUuid: string,
  instanceId: string
): Record<string, unknown> | undefined {
  return forms[formUuid]?.[instanceId]?.handle?.getState();
}

/** For useSyncExternalStore: re-render instances when a rule sets a property. */
export function subscribeOverrides(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOverridesRevision(): number {
  return revision;
}

export interface RuleElementApi {
  properties: Record<string, unknown>;
  state: Record<string, unknown>;
  setProperty(name: string, value: unknown): void;
  runAction(name: string): void;
}

/** `feathery.elements` for rule code: the current step's instances by key. */
export function getRuleElements(
  formUuid: string,
  step: any,
  definitions: Record<string, ElementDefinitionEntry> | undefined,
  fieldValues: Record<string, unknown>
): Record<string, RuleElementApi> {
  const elements: Record<string, RuleElementApi> = {};
  (step?.element_instances ?? []).forEach((instance: any) => {
    const manifest =
      definitions?.[`${instance.definition_id}:${instance.version}`]?.manifest;
    if (!manifest) return;
    elements[instance.key] = {
      get properties() {
        return resolveProperties(manifest, instance.properties, {
          overrides: getPropertyOverrides(formUuid, instance.id),
          fieldValues
        });
      },
      get state() {
        return getInstanceState(formUuid, instance.id) ?? manifest.state ?? {};
      },
      setProperty: (name, value) => {
        if (!manifest.properties?.[name]?.writable) {
          console.warn(
            `Feathery: property "${name}" of element "${instance.key}" is not writable`
          );
          return;
        }
        setPropertyOverride(formUuid, instance.id, name, value);
      },
      runAction: (name) => {
        if (!manifest.actions?.[name]) {
          console.warn(
            `Feathery: element "${instance.key}" has no action "${name}"`
          );
          return;
        }
        runInstanceAction(formUuid, instance.id, name);
      }
    };
  });
  return elements;
}
