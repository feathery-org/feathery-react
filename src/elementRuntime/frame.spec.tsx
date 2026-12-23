import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { defineElement } from './define';
import { mountElementFrame } from './frame';
import { featheryDoc, featheryWindow } from '../utils/browser';

const mockToggle = defineElement({
  key: 'toggle',
  name: 'Toggle',
  kind: 'field',
  value: 'boolean',
  events: { flipped: { label: 'Flipped' } },
  render: ({ value, setValue, emit, mode }: any) => (
    <button
      onClick={() => {
        setValue(!value);
        emit('flipped', { to: !value });
      }}
    >
      {mode} {value ? 'on' : 'off'}
    </button>
  )
});

jest.mock('./loader', () => ({
  loadDefinition: jest.fn((url: string) =>
    url.includes('missing')
      ? Promise.reject(new Error('artifact not found'))
      : Promise.resolve(mockToggle)
  ),
  loadDefinitionFromCode: jest.fn(() => Promise.resolve(mockToggle))
}));

const instance = {
  id: 'inst-1',
  key: 'toggle_1',
  definitionKey: 'toggle',
  version: 1,
  properties: {}
};

// In jsdom the top window is its own parent, so it stands in for both sides
const send = (data: any, source: any = featheryWindow()) =>
  act(async () => {
    featheryWindow().dispatchEvent(
      new MessageEvent('message', { data, source })
    );
  });

describe('mountElementFrame', () => {
  let posted: jest.SpyInstance;
  let root: HTMLElement;

  beforeEach(async () => {
    posted = jest
      .spyOn(featheryWindow(), 'postMessage')
      .mockImplementation(() => {});
    root = featheryDoc().createElement('div');
    featheryDoc().body.appendChild(root);
    await act(async () => mountElementFrame(root));
  });

  afterEach(() => {
    posted.mockRestore();
    root.remove();
  });

  const messages = () => posted.mock.calls.map(([message]) => message);

  it('announces itself, then renders what the parent sends', async () => {
    expect(messages()).toContainEqual({ type: 'feathery-element:ready' });

    await send({
      type: 'feathery-element:render',
      source: { artifactUrl: 'https://cdn.test/toggle.js' },
      instance,
      mode: 'edit',
      value: true
    });
    expect(await screen.findByText('edit on')).toBeInTheDocument();
    expect(root.querySelector('[data-el="inst-1"]')).not.toBeNull();
  });

  it('keeps the value locally in live mode and reports value and events', async () => {
    await send({
      type: 'feathery-element:render',
      source: { code: 'export default {}' },
      instance,
      mode: 'live'
    });
    fireEvent.click(await screen.findByText('live off'));
    expect(await screen.findByText('live on')).toBeInTheDocument();
    expect(messages()).toContainEqual({
      type: 'feathery-element:value',
      value: true
    });
    expect(messages()).toContainEqual({
      type: 'feathery-element:event',
      event: 'flipped',
      payload: { to: true }
    });
  });

  it('does not change the value or report anything in edit mode', async () => {
    await send({
      type: 'feathery-element:render',
      source: { artifactUrl: 'https://cdn.test/toggle.js' },
      instance,
      mode: 'edit'
    });
    posted.mockClear();
    fireEvent.click(await screen.findByText('edit off'));
    expect(screen.getByText('edit off')).toBeInTheDocument();
    expect(messages()).toEqual([]);
  });

  it('reports a failed load', async () => {
    await send({
      type: 'feathery-element:render',
      source: { artifactUrl: 'https://cdn.test/missing.js' },
      instance,
      mode: 'edit'
    });
    await waitFor(() =>
      expect(messages()).toContainEqual({
        type: 'feathery-element:error',
        message: 'artifact not found'
      })
    );
  });

  it('ignores messages that do not come from the parent window', async () => {
    await send(
      {
        type: 'feathery-element:render',
        source: { artifactUrl: 'https://cdn.test/toggle.js' },
        instance,
        mode: 'edit'
      },
      null
    );
    expect(screen.queryByText('edit off')).toBeNull();
  });
});
