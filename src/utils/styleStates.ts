import { evalComparisonRule, ResolvedComparisonRule } from './logic';

// A condition has the shape of an element's hide_if. Conditions sharing an
// index are AND-ed, and separate indexes are OR-ed.
interface StyleStateCondition extends ResolvedComparisonRule {
  index: number;
}

// A condition-driven style state, defined once per step. While its conditions
// hold, an element's `cond_<id>_<style key>` values replace its base values.
export interface StyleState {
  id: string;
  conditions?: StyleStateCondition[];
}

const stylePrefix = (stateId: string) => `cond_${stateId}_`;

// Fields whose values decide which states apply, so the form can rerender
// when one of them changes.
export function getStyleStateReferences(states: StyleState[] = []) {
  const references = new Set<string>();
  states.forEach((state) =>
    (state.conditions ?? []).forEach((condition) => {
      references.add(condition.field_key);
      (condition.values ?? []).forEach(
        (value) =>
          value !== null &&
          typeof value === 'object' &&
          references.add(value.field_key)
      );
    })
  );
  return references;
}

function isStateActive(
  state: StyleState,
  repeat?: number,
  internalId?: string
) {
  const groups = new Map<number, StyleStateCondition[]>();
  (state.conditions ?? []).forEach((condition) => {
    const group = groups.get(condition.index) ?? [];
    groups.set(condition.index, [...group, condition]);
  });
  // A state with no conditions never applies.
  return Array.from(groups.values()).some((group) =>
    group.every((condition) =>
      evalComparisonRule(condition, repeat, internalId)
    )
  );
}

// Ids of the states whose conditions hold, in the step's order.
export function getActiveStyleStates(
  states: StyleState[] = [],
  repeat?: number,
  internalId?: string
) {
  return states
    .filter((state) => isStateActive(state, repeat, internalId))
    .map((state) => state.id);
}

type Styles = Record<string, any>;

const isSet = (value: unknown) =>
  value !== undefined && value !== null && value !== '';

// When several active states set the same key, the later state wins.
function collectOverrides(styles: Styles | undefined, activeIds: string[]) {
  const overrides: Styles = {};
  if (!styles) return overrides;
  const keys = Object.keys(styles).filter((key) => key.startsWith('cond_'));
  if (keys.length === 0) return overrides;
  activeIds.forEach((id) => {
    const prefix = stylePrefix(id);
    keys.forEach((key) => {
      if (key.startsWith(prefix) && isSet(styles[key]))
        overrides[key.slice(prefix.length)] = styles[key];
    });
  });
  return overrides;
}

// Button and text colors live on their rich text runs, which win over the
// element's own font color.
function recolorText(properties: any, color?: string, mobileColor?: string) {
  const runs = properties?.text_formatted;
  if (!Array.isArray(runs) || (!color && !mobileColor)) return properties;
  return {
    ...properties,
    text_formatted: runs.map((run: any) => {
      const attributes = { ...run.attributes };
      if (color) {
        attributes.font_color = color;
        delete attributes.mobile_font_color;
      }
      if (mobileColor) attributes.mobile_font_color = mobileColor;
      return { ...run, attributes };
    })
  };
}

// Returns the element or container as it should render while the given
// states are active. Built-in states (hover, selected, disabled) then layer
// on top as usual, since they read the resulting base styles.
export function applyStyleStates<T extends Record<string, any>>(
  node: T,
  activeIds: string[]
): T {
  if (activeIds.length === 0) return node;
  const overrides = collectOverrides(node.styles, activeIds);
  const mobileOverrides = collectOverrides(node.mobile_styles, activeIds);
  const overrideKeys = Object.keys(overrides);
  if (overrideKeys.length === 0 && Object.keys(mobileOverrides).length === 0)
    return node;

  const styles = { ...node.styles, ...overrides };
  // A gradient would otherwise keep painting over the state's background.
  if ('background_color' in overrides && !('gradient_color' in overrides))
    styles.gradient_color = '';

  // A base mobile value would otherwise beat the state on small screens.
  const mobileStyles: Styles = { ...node.mobile_styles };
  overrideKeys.forEach((key) => {
    if (mobileStyles[key] !== undefined) mobileStyles[key] = overrides[key];
  });
  Object.assign(mobileStyles, mobileOverrides);
  if (
    'background_color' in overrides &&
    mobileStyles.gradient_color !== undefined &&
    !('gradient_color' in mobileOverrides)
  )
    mobileStyles.gradient_color = '';

  const hasMobileStyles =
    node.mobile_styles !== undefined || Object.keys(mobileStyles).length > 0;

  return {
    ...node,
    styles,
    ...(hasMobileStyles && { mobile_styles: mobileStyles }),
    properties: recolorText(
      node.properties,
      overrides.font_color,
      mobileOverrides.font_color
    )
  };
}
