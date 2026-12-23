import type {
  DataSourceRows,
  DataSourceValue,
  LoadedElement,
  PropertyDef,
  Row
} from './contract';

export interface ResolveOptions {
  /** Rule overrides, by property name. They win over saved values. */
  overrides?: Record<string, unknown>;
  /** Rows already resolved by the caller, by property name. */
  dataSources?: Record<string, DataSourceRows>;
  /** Field values by key, for `{ source: 'field' }` data sources. */
  fieldValues?: Record<string, unknown>;
  /** Fills {{variables}} in string values. */
  resolveText?: (text: string) => string;
}

function defaultFor(prop: PropertyDef): unknown {
  if ('default' in prop && prop.default !== undefined) return prop.default;
  if (prop.control === 'toggle') return false;
  if (prop.control === 'number' || prop.control === 'image') return null;
  if (prop.control === 'select') return prop.options[0];
  if (prop.control === 'dataSource') return { source: 'static', rows: [] };
  return '';
}

function toRow(entry: unknown): Row {
  if (entry && typeof entry === 'object' && !Array.isArray(entry))
    return entry as Row;
  return { value: entry, label: entry == null ? '' : String(entry) };
}

function resolveRows(
  value: DataSourceValue | undefined,
  fieldValues: Record<string, unknown>
): Row[] {
  if (value?.source === 'static') return value.rows ?? [];
  if (value?.source === 'field') {
    const fieldValue = fieldValues[value.field_key];
    return Array.isArray(fieldValue) ? fieldValue.map(toRow) : [];
  }
  return [];
}

/** The rows of every dataSource property, by property name. */
export function resolveDataSources(
  manifest: { properties: Record<string, PropertyDef> },
  saved: Record<string, unknown>,
  fieldValues: Record<string, unknown>
): Record<string, DataSourceRows> {
  const sources: Record<string, DataSourceRows> = {};
  Object.entries(manifest.properties ?? {}).forEach(([name, prop]) => {
    if (prop.control !== 'dataSource') return;
    sources[name] = {
      rows: resolveRows(saved[name] as DataSourceValue, fieldValues),
      loading: false
    };
  });
  return sources;
}

/** What render() sees: defaults, saved values, rule overrides, data sources. */
export function resolveProperties(
  manifest: { properties: Record<string, PropertyDef> },
  saved: Record<string, unknown> = {},
  opts: ResolveOptions = {}
): Record<string, unknown> {
  const { overrides = {}, dataSources = {}, fieldValues = {} } = opts;
  const resolved: Record<string, unknown> = {};
  Object.entries(manifest.properties ?? {}).forEach(([name, prop]) => {
    const value = overrides[name] ?? saved[name] ?? defaultFor(prop);
    if (prop.control === 'dataSource') {
      resolved[name] = dataSources[name] ?? {
        rows: resolveRows(value as DataSourceValue, fieldValues),
        loading: false
      };
    } else if (typeof value === 'string' && opts.resolveText) {
      resolved[name] = opts.resolveText(value);
    } else resolved[name] = value;
  });
  return resolved;
}

export function isEmptyValue(
  element: Pick<LoadedElement, 'isEmpty'> | undefined,
  value: unknown
): boolean {
  if (element?.isEmpty) {
    try {
      return Boolean(element.isEmpty(value ?? null));
    } catch (e) {
      // A throwing isEmpty must not break validation: use the default check
      console.warn('Feathery: element isEmpty() threw', e);
    }
  }
  return (
    value == null || value === '' || (Array.isArray(value) && !value.length)
  );
}

/** The element's own validate() message for a non-empty value, or ''. */
export function validateValue(
  element: Pick<LoadedElement, 'validate'> | undefined,
  value: unknown,
  properties: Record<string, unknown>
): string {
  if (!element?.validate) return '';
  try {
    return element.validate(value, { properties }) || '';
  } catch (e) {
    // A throwing validator must not block the step
    console.warn('Feathery: element validate() threw', e);
    return '';
  }
}
