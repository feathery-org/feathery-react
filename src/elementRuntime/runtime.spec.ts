import { defineElement, installGlobals } from './define';
import {
  isEmptyValue,
  resolveDataSources,
  resolveProperties,
  validateValue
} from './resolve';
import { compilePartStyles, scopeDefinitionCss } from './styles';
import { replaceScopeVariables } from './slotScope';
import type { PropertyDef } from './contract';

const properties: Record<string, PropertyDef> = {
  title: { label: 'Title', control: 'text', default: 'Hello' },
  max: { label: 'Max', control: 'number', default: 5, writable: true },
  limit: { label: 'Limit', control: 'number' },
  on: { label: 'On', control: 'toggle' },
  size: { label: 'Size', control: 'select', options: ['s', 'm'] },
  logo: { label: 'Logo', control: 'image' },
  options: {
    label: 'Options',
    control: 'dataSource',
    item: { label: 'string' }
  }
};

describe('resolveProperties', () => {
  it('fills declared defaults and per-control fallbacks', () => {
    expect(resolveProperties({ properties }, {})).toEqual({
      title: 'Hello',
      max: 5,
      limit: null,
      on: false,
      size: 's',
      logo: null,
      options: { rows: [], loading: false }
    });
  });

  it('prefers rule overrides over saved values over defaults', () => {
    const resolved = resolveProperties(
      { properties },
      { title: 'Saved', max: 3 },
      { overrides: { max: 9 } }
    );
    expect(resolved.title).toBe('Saved');
    expect(resolved.max).toBe(9);
  });

  it('ignores saved values for properties the manifest does not declare', () => {
    expect(resolveProperties({ properties }, { rogue: 1 })).not.toHaveProperty(
      'rogue'
    );
  });

  it('resolves static and field data sources to rows', () => {
    const fromStatic = resolveProperties(
      { properties },
      { options: { source: 'static', rows: [{ label: 'A' }] } }
    );
    expect(fromStatic.options).toEqual({
      rows: [{ label: 'A' }],
      loading: false
    });

    const fromField = resolveProperties(
      { properties },
      { options: { source: 'field', field_key: 'picks' } },
      { fieldValues: { picks: ['x', { label: 'Y' }] } }
    );
    expect(fromField.options).toEqual({
      rows: [{ value: 'x', label: 'x' }, { label: 'Y' }],
      loading: false
    });
  });

  it('gives no rows when the source field is not an array', () => {
    expect(
      resolveDataSources(
        { properties },
        { options: { source: 'field', field_key: 'picks' } },
        { picks: 'scalar' }
      )
    ).toEqual({ options: { rows: [], loading: false } });
  });

  it('uses rows the caller already resolved and fills text variables', () => {
    const resolved = resolveProperties(
      { properties },
      { title: 'Hi {{name}}' },
      {
        dataSources: { options: { rows: [{ label: 'Z' }], loading: true } },
        resolveText: (text) => text.replace('{{name}}', 'Ada')
      }
    );
    expect(resolved.title).toBe('Hi Ada');
    expect(resolved.options).toEqual({ rows: [{ label: 'Z' }], loading: true });
  });
});

describe('isEmptyValue and validateValue', () => {
  it('falls back to null, empty string and empty array', () => {
    expect(isEmptyValue(undefined, null)).toBe(true);
    expect(isEmptyValue(undefined, '')).toBe(true);
    expect(isEmptyValue(undefined, [])).toBe(true);
    expect(isEmptyValue(undefined, 0)).toBe(false);
    expect(isEmptyValue(undefined, false)).toBe(false);
  });

  it("uses the element's own isEmpty", () => {
    const element = { isEmpty: (value: any) => !value };
    expect(isEmptyValue(element, 0)).toBe(true);
    expect(isEmptyValue(element, 3)).toBe(false);
  });

  it('falls back to the default check when isEmpty throws', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const element = {
      isEmpty: () => {
        throw new Error('boom');
      }
    };
    expect(isEmptyValue(element, '')).toBe(true);
    expect(isEmptyValue(element, 'x')).toBe(false);
    warn.mockRestore();
  });

  it('returns the validate message, or an empty string', () => {
    const element = {
      validate: (value: any, { properties }: any) =>
        value > properties.max ? 'Too many' : null
    };
    expect(validateValue(element, 6, { max: 5 })).toBe('Too many');
    expect(validateValue(element, 4, { max: 5 })).toBe('');
    expect(validateValue(undefined, 4, {})).toBe('');
  });

  it('does not block the step when validate throws', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const element = {
      validate: () => {
        throw new Error('boom');
      }
    };
    expect(validateValue(element, 1, {})).toBe('');
    warn.mockRestore();
  });
});

describe('compilePartStyles', () => {
  it('compiles base, native and custom states', () => {
    const css = compilePartStyles('inst-1', {
      star: {
        base: { color: 'red', 'border-width': '1px' },
        hover: { color: 'blue' },
        selected: { opacity: '1' }
      }
    });
    expect(css).toContain(
      '[data-el="inst-1"] [data-part="star"] {\n  color: red;\n  border-width: 1px;\n  border-style: solid;\n}'
    );
    expect(css).toContain(
      '[data-el="inst-1"] [data-part="star"]:hover, [data-el="inst-1"] [data-part="star"][data-hover] {\n  color: blue;\n}'
    );
    expect(css).toContain(
      '[data-el="inst-1"] [data-part="star"][data-selected] {\n  opacity: 1;\n}'
    );
  });

  it('skips empty values and anything that could break out of the rule', () => {
    expect(
      compilePartStyles('i', {
        star: { base: { color: '', padding: '1px; } body { display: none' } },
        'bad"part': { base: { color: 'red' } }
      })
    ).toBe('');
    expect(compilePartStyles('i', undefined)).toBe('');
  });
});

describe('scopeDefinitionCss', () => {
  it('nests the author css under the definition version', () => {
    expect(
      scopeDefinitionCss('rating', 3, "[data-part='star'] { color: red; }")
    ).toBe(
      '[data-element="rating@3"] {\n[data-part=\'star\'] { color: red; }\n}'
    );
  });

  it('emits nothing for empty css', () => {
    expect(scopeDefinitionCss('rating', 3, '  ')).toBe('');
  });
});

describe('replaceScopeVariables', () => {
  it('fills index and item paths, and leaves other variables alone', () => {
    const scope = {
      index: 2,
      item: { name: 'Ada', address: { city: 'Rome' } }
    };
    expect(
      replaceScopeVariables(
        '{{index}}: {{item.name}} of {{ item.address.city }} {{item.none}}|{{other}}',
        scope
      )
    ).toBe('2: Ada of Rome |{{other}}');
  });

  it('keeps the text when there is no scope', () => {
    expect(replaceScopeVariables('{{item.name}}', null)).toBe('{{item.name}}');
  });
});

describe('defineElement and installGlobals', () => {
  it('fills the optional sections', () => {
    const element = defineElement({
      key: 'text',
      name: 'Text',
      kind: 'display',
      render: () => null
    });
    expect(element).toMatchObject({
      chrome: true,
      css: '',
      properties: {},
      state: {},
      actions: {},
      events: {},
      slots: {},
      parts: {}
    });
  });

  it('exposes react, the plain jsx runtime and the element api', () => {
    installGlobals();
    const shared = (globalThis as any).__FEATHERY_ELEMENTS__;
    expect(typeof shared.react.useState).toBe('function');
    expect(typeof shared.jsxRuntime.jsx).toBe('function');
    expect(typeof shared.jsxRuntime.jsxs).toBe('function');
    expect(shared.jsxRuntime.Fragment).toBe(shared.react.Fragment);
    expect(shared.elements.defineElement).toBe(defineElement);
    installGlobals();
    expect((globalThis as any).__FEATHERY_ELEMENTS__).toBe(shared);
  });
});
