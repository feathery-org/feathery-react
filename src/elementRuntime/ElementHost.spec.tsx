import React, { createRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { defineElement } from './define';
import { ElementHost } from './ElementHost';
import type { ElementHostHandle, ElementHostProps } from './contract';
import { featheryDoc } from '../utils/browser';

const counter = defineElement({
  key: 'counter',
  name: 'Counter',
  kind: 'field',
  value: 'number',
  css: "[data-part='box'] { color: red; }",
  properties: {
    step: { label: 'Step', control: 'number', default: 1, writable: true },
    title: { label: 'Title', control: 'text', default: 'Count' }
  },
  parts: { box: { styles: ['text'], states: ['selected'] } },
  slots: { footer: { label: 'Footer' } },
  state: { open: false },
  actions: {
    toggle: { label: 'Toggle', run: (state: any) => ({ open: !state.open }) }
  },
  events: { bumped: { label: 'Bumped' } },
  render: ({
    value,
    setValue,
    properties,
    field,
    state,
    actions,
    slots,
    parts,
    emit,
    click,
    mode
  }: any) => {
    // Authors may use hooks inside render
    const [local, setLocal] = useState(0);
    return (
      <div {...parts.box({ selected: value > 0, idle: false })}>
        <span data-testid='title'>{properties.title}</span>
        <span data-testid='mode'>{mode}</span>
        <span data-testid='local'>{local}</span>
        <button
          id={field.id}
          onClick={() => setValue((value ?? 0) + properties.step)}
        >
          value {value ?? 'none'}
        </button>
        <button onClick={() => setLocal(local + 1)}>local</button>
        <button onClick={actions.toggle}>
          {state.open ? 'open' : 'closed'}
        </button>
        <button onClick={() => emit('bumped', { by: properties.step })}>
          emit
        </button>
        <button onClick={click.run}>
          {click.pending ? 'pending' : 'click'}
        </button>
        {slots.footer()}
      </div>
    );
  }
});

const instance = {
  id: 'inst-1',
  key: 'counter_1',
  definitionKey: 'counter',
  version: 2,
  properties: { title: 'Saved title' },
  partStyles: { box: { base: { color: 'blue' } } }
};

const renderHost = (props: Partial<ElementHostProps> = {}) =>
  render(
    <ElementHost element={counter} instance={instance} mode='live' {...props} />
  );

// jsdom's CSS parser predates native nesting and reports the scoped
// definition css as unparseable; browsers accept it.
let consoleError: jest.SpyInstance;
beforeEach(() => {
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
  featheryDoc()
    .head.querySelectorAll('style')
    .forEach((tag: Element) => tag.remove());
});

describe('ElementHost', () => {
  it('wraps the element with the contract host attributes', () => {
    const { container } = renderHost();
    const host = container.firstElementChild as HTMLElement;
    expect(host.getAttribute('data-el')).toBe('inst-1');
    expect(host.getAttribute('data-element')).toBe('counter@2');
    expect(host.getAttribute('data-mode')).toBe('live');
    expect(screen.getByTestId('title').textContent).toBe('Saved title');
  });

  it('returns part attrs with only the active states', () => {
    const { container } = renderHost({ value: 3 });
    const box = container.querySelector('[data-part="box"]') as HTMLElement;
    expect(box.hasAttribute('data-selected')).toBe(true);
    expect(box.hasAttribute('data-idle')).toBe(false);
  });

  it('reports value changes through onChange', () => {
    const onChange = jest.fn();
    renderHost({ value: 2, onChange, propertyOverrides: { step: 5 } });
    fireEvent.click(screen.getByText('value 2'));
    expect(onChange).toHaveBeenCalledWith(7);
  });

  it('holds state, runs actions from render and from the handle', () => {
    const hostRef = createRef<ElementHostHandle>();
    renderHost({ hostRef });
    fireEvent.click(screen.getByText('closed'));
    expect(screen.getByText('open')).toBeInTheDocument();
    expect(hostRef.current?.getState()).toEqual({ open: true });
    act(() => hostRef.current?.runAction('toggle'));
    expect(screen.getByText('closed')).toBeInTheDocument();
    act(() => hostRef.current?.runAction('missing'));
    expect(screen.getByText('closed')).toBeInTheDocument();
  });

  it('keeps author hook state across host re-renders', () => {
    const { rerender } = renderHost();
    fireEvent.click(screen.getByText('local'));
    rerender(
      <ElementHost
        element={counter}
        instance={instance}
        mode='live'
        value={1}
      />
    );
    expect(screen.getByTestId('local').textContent).toBe('1');
  });

  it('emits in live mode only', () => {
    const onEmit = jest.fn();
    const { unmount } = renderHost({ onEmit });
    fireEvent.click(screen.getByText('emit'));
    expect(onEmit).toHaveBeenCalledWith('bumped', { by: 1 });
    unmount();

    onEmit.mockClear();
    renderHost({ onEmit, mode: 'edit' });
    fireEvent.click(screen.getByText('emit'));
    expect(onEmit).not.toHaveBeenCalled();
  });

  it('shows click as pending until onClick settles', async () => {
    let finish: () => void = () => {};
    const onClick = jest.fn(
      () => new Promise<void>((resolve) => (finish = resolve))
    );
    renderHost({ onClick });
    fireEvent.click(screen.getByText('click'));
    expect(await screen.findByText('pending')).toBeInTheDocument();
    expect(onClick).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(await screen.findByText('click')).toBeInTheDocument();
  });

  it('does not run click in edit mode', () => {
    const onClick = jest.fn();
    renderHost({ onClick, mode: 'edit' });
    fireEvent.click(screen.getByText('click'));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('draws field chrome: label, required mark, help and error', () => {
    const { container } = renderHost({
      field: {
        id: 'count',
        label: 'How many',
        required: true,
        disabled: false,
        error: 'Too few',
        help: 'Pick one'
      }
    });
    const label = container.querySelector('[data-part="label"]') as HTMLElement;
    expect(label.textContent).toBe('How many *');
    expect(label.getAttribute('for')).toBe('count');
    expect(screen.getByText('Pick one')).toBeInTheDocument();
    expect(screen.getByRole('alert').textContent).toBe('Too few');
    expect(screen.getByRole('alert').getAttribute('data-part')).toBe('error');
  });

  it('leaves chrome to the element when chrome is false or it is not a field', () => {
    const field = {
      id: 'count',
      label: 'How many',
      required: false,
      disabled: false,
      error: 'Too few'
    };
    const own = renderHost({ element: { ...counter, chrome: false }, field });
    expect(own.container.querySelector('[data-part="label"]')).toBeNull();
    own.unmount();
    const display = renderHost({
      element: { ...counter, kind: 'display' },
      field
    });
    expect(display.container.querySelector('[data-part="label"]')).toBeNull();
  });

  it('renders slots through the functions it is given', () => {
    renderHost({ slots: { footer: () => <em>footer content</em> } });
    expect(screen.getByText('footer content')).toBeInTheDocument();
  });

  it('injects one definition style per version and one per instance', () => {
    const first = renderHost();
    const second = renderHost({ instance: { ...instance, id: 'inst-2' } });
    const definitionTags = featheryDoc().head.querySelectorAll(
      'style[data-feathery-element-style="counter@2"]'
    );
    expect(definitionTags).toHaveLength(1);
    expect(definitionTags[0].textContent).toBe(
      '[data-element="counter@2"] {\n[data-part=\'box\'] { color: red; }\n}'
    );
    expect(first.container.querySelector('style')?.innerHTML).toContain(
      '[data-el="inst-1"] [data-part="box"] {\n  color: blue;\n}'
    );
    expect(second.container.querySelector('style')?.innerHTML).toContain(
      '[data-el="inst-2"]'
    );

    first.unmount();
    expect(
      featheryDoc().head.querySelectorAll(
        'style[data-feathery-element-style="counter@2"]'
      )
    ).toHaveLength(1);
    second.unmount();
    expect(
      featheryDoc().head.querySelectorAll('style[data-feathery-element-style]')
    ).toHaveLength(0);
  });

  it('shows a compact error instead of crashing, and recovers on a new module', () => {
    const onError = jest.fn();
    const broken = {
      ...counter,
      render: () => {
        throw new Error('render exploded');
      }
    };
    const { rerender } = render(
      <div>
        <span>sibling</span>
        <ElementHost
          element={broken}
          instance={instance}
          mode='live'
          onError={onError}
        />
      </div>
    );
    expect(screen.getByText('sibling')).toBeInTheDocument();
    // End users never see the exception text
    expect(screen.getByRole('alert').textContent).toBe(
      'This part of the form could not be displayed.'
    );
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'render exploded' })
    );

    rerender(
      <div>
        <span>sibling</span>
        <ElementHost element={counter} instance={instance} mode='live' />
      </div>
    );
    expect(screen.getByTestId('title')).toBeInTheDocument();
  });
});
