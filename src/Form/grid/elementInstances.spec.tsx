import React from 'react';
import { render, screen } from '@testing-library/react';
import ThumbnailRenderer from '../ThumbnailRenderer';
import { featheryWindow } from '../../utils/browser';
import { defineElement } from '../../elementRuntime/define';

const list = defineElement({
  key: 'list',
  name: 'List',
  kind: 'container',
  properties: {
    heading: { label: 'Heading', control: 'text', default: 'Items' },
    items: { label: 'Items', control: 'dataSource', item: { name: 'string' } }
  },
  slots: {
    header: { label: 'Header' },
    row: { label: 'Row', each: 'items' }
  },
  render: ({ properties, slots }: any) => (
    <section>
      <h2>{properties.heading}</h2>
      {slots.header()}
      <ul>
        {properties.items.rows.map((item: any, index: number) => (
          <li key={index}>{slots.row({ item, index })}</li>
        ))}
      </ul>
    </section>
  )
});

const badge = defineElement({
  key: 'badge',
  name: 'Badge',
  kind: 'display',
  properties: { text: { label: 'Text', control: 'text', default: 'New' } },
  render: ({ properties, mode }: any) => (
    <span data-testid='badge' data-render-mode={mode}>
      {properties.text}
    </span>
  )
});

const mockElements: Record<string, any> = {
  'https://cdn.test/list.js': list,
  'https://cdn.test/badge.js': badge
};

jest.mock('../../elementRuntime/loader', () => ({
  getLoadedDefinition: (url: string) => mockElements[url],
  loadDefinition: (url: string) => Promise.resolve(mockElements[url])
}));

const container = (position: number[], properties: any = {}) => ({
  id: `c-${position.join('-') || 'root'}`,
  key: `c-${position.join('-') || 'root'}`,
  position,
  properties,
  styles: {},
  mobile_styles: {},
  width: 'fill',
  height: 'fit'
});

const text = (id: string, position: number[], value: string) => ({
  id,
  key: id,
  position,
  properties: {
    text: value,
    text_formatted: [{ insert: value, attributes: {} }]
  },
  styles: {},
  mobile_styles: {}
});

const instance = (id: string, position: number[], extra: any) => ({
  id,
  key: id,
  position,
  styles: {},
  mobile_styles: {},
  properties: {},
  part_styles: {},
  actions: [],
  servar: null,
  ...extra
});

const step = {
  id: 'step-id',
  key: 'step-key',
  next_conditions: [],
  subgrids: [
    container([]),
    container([0]),
    // Slot-bearing instance: wrapper + instance + one container per slot
    container([1], { element_wrapper: true }),
    container([1, 1], { element_slot: 'header' }),
    container([1, 2], { element_slot: 'row' })
  ],
  texts: [
    text('header-text', [1, 1, 0], 'Header copy'),
    text('row-text', [1, 2, 0], '{{index}}. {{item.name}}')
  ],
  element_instances: [
    instance('badge-1', [0], {
      definition_id: 'def-badge',
      definition_key: 'badge',
      version: 1,
      properties: { text: 'Hello badge' }
    }),
    instance('list-1', [1, 0], {
      definition_id: 'def-list',
      definition_key: 'list',
      version: 3,
      properties: {
        items: {
          source: 'static',
          rows: [{ name: 'Ada' }, { name: 'Grace' }]
        }
      }
    })
  ],
  buttons: [],
  servar_fields: [],
  progress_bars: [],
  images: [],
  videos: [],
  tables: []
};

const elementDefinitions = {
  'def-badge:1': {
    definition_id: 'def-badge',
    key: 'badge',
    version: 1,
    manifest: {},
    artifact_url: 'https://cdn.test/badge.js',
    hash: 'a'
  },
  'def-list:3': {
    definition_id: 'def-list',
    key: 'list',
    version: 3,
    manifest: {},
    artifact_url: 'https://cdn.test/list.js',
    hash: 'b'
  }
};

describe('element instances in the grid', () => {
  beforeAll(() => {
    const browserWindow = featheryWindow();
    browserWindow.matchMedia =
      browserWindow.matchMedia ||
      (() =>
        ({
          matches: false,
          addEventListener: jest.fn(),
          removeEventListener: jest.fn()
        } as any));
  });

  it('renders a leaf instance through the element host', () => {
    const { container: root } = render(
      <ThumbnailRenderer
        formId='form-id'
        step={step}
        elementDefinitions={elementDefinitions}
      />
    );
    expect(screen.getByTestId('badge').textContent).toBe('Hello badge');
    // A thumbnail has no live form behind it
    expect(screen.getByTestId('badge').getAttribute('data-render-mode')).toBe(
      'edit'
    );
    expect(
      root.querySelector('[data-el="badge-1"][data-element="def-badge@1"]')
    ).not.toBeNull();
  });

  it('renders a wrapper through its instance, with slots placed by the element', () => {
    render(
      <ThumbnailRenderer
        formId='form-id'
        step={step}
        elementDefinitions={elementDefinitions}
      />
    );
    expect(screen.getByText('Items')).toBeInTheDocument();
    // The slot container renders once where the element put it, not in flow
    expect(screen.getAllByText('Header copy')).toHaveLength(1);
    expect(screen.getByText('Header copy').closest('section')).not.toBeNull();
  });

  it('renders an each slot once per row, with text resolved from the scope', () => {
    render(
      <ThumbnailRenderer
        formId='form-id'
        step={step}
        elementDefinitions={elementDefinitions}
      />
    );
    expect(screen.getByText('0. Ada').closest('li')).not.toBeNull();
    expect(screen.getByText('1. Grace').closest('li')).not.toBeNull();
    expect(screen.queryByText('{{index}}. {{item.name}}')).toBeNull();
  });

  it('draws a placeholder instead of crashing when definitions are missing', () => {
    const { container: root } = render(
      <ThumbnailRenderer formId='form-id' step={step} />
    );
    expect(root.querySelectorAll('[data-element-placeholder]')).toHaveLength(2);
    expect(screen.queryByTestId('badge')).toBeNull();
  });
});
