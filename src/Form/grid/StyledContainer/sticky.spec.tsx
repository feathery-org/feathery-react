import { render, renderHook } from '@testing-library/react';
import { StyledContainer } from '.';
import { useFormattedNode } from './hooks';
import { getContainerStyles } from './styles';
import { FORM_Z_INDEX } from '../../../utils/styles';

const BREAKPOINT = 480;
const MOBILE = `@media (max-width: ${BREAKPOINT}px)`;
const STICKY_KEYS = ['position', 'top', 'alignSelf', 'zIndex'];

const containerNode = ({
  styles = {},
  mobileStyles,
  parentAxis = 'row',
  width = 'fill'
}: {
  styles?: Record<string, unknown>;
  mobileStyles?: Record<string, unknown>;
  parentAxis?: string;
  width?: string;
} = {}) => {
  const parent: any = {
    id: 'row',
    axis: parentAxis,
    height: 'fit',
    styles: {},
    parent: { id: 'root' }
  };
  const node: any = {
    id: 'sidebar',
    key: 'sidebar',
    type: 'container',
    isElement: false,
    parent,
    children: [],
    properties: {},
    axis: 'column',
    height: 'fit',
    width,
    styles,
    ...(mobileStyles ? { mobile_styles: mobileStyles } : {})
  };
  parent.children = [{ id: 'content' }, node];
  return node;
};

// The editor passes its own cell, which carries the form's node as renderData
const editorNode = (node: any) => ({
  ...node,
  uuid: 'editor-cell',
  model: {},
  renderData: node
});

// The container style pipeline as StyledContainer runs it, split into the
// desktop declarations and those inside the mobile breakpoint.
const containerStyles = (_node: any) => {
  const { result } = renderHook(() => useFormattedNode(_node));
  const { node, rawNode } = result.current;
  const { [MOBILE]: mobile = {}, ...desktop } = getContainerStyles(
    node,
    rawNode,
    undefined,
    BREAKPOINT
  ) as any;
  return { desktop, mobile };
};

const pick = (styles: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(styles).filter(([key]) => STICKY_KEYS.includes(key))
  );

describe('sticky container styles', () => {
  it('sticks at the default 16px offset, aligned to the top of its row', () => {
    const { desktop, mobile } = containerStyles(
      containerNode({ styles: { position: 'sticky' } })
    );
    const sticky = {
      position: 'sticky',
      top: '16px',
      alignSelf: 'flex-start',
      zIndex: FORM_Z_INDEX
    };
    expect(pick(desktop)).toEqual(sticky);
    expect(pick(mobile)).toEqual(sticky);
  });

  it.each([
    [0, '0px'],
    [72, '72px'],
    ['24', '24px'],
    ['', '16px'],
    [null, '16px']
  ])('pins at a sticky_top of %p', (stickyTop, top) => {
    const { desktop } = containerStyles(
      containerNode({ styles: { position: 'sticky', sticky_top: stickyTop } })
    );
    expect(desktop.top).toBe(top);
  });

  it('wins over the row alignment the container would otherwise take', () => {
    const { desktop } = containerStyles(
      containerNode({
        styles: { position: 'sticky', layout: 'center' },
        width: '200px'
      })
    );
    expect(desktop.alignSelf).toBe('flex-start');
  });

  it('leaves alignment in a column to the column', () => {
    const { desktop } = containerStyles(
      containerNode({ styles: { position: 'sticky' }, parentAxis: 'column' })
    );
    expect(desktop.position).toBe('sticky');
    expect(desktop.alignSelf).toBeUndefined();
  });

  it('takes a desktop sticky container back to normal layout on mobile', () => {
    const { desktop, mobile } = containerStyles(
      containerNode({
        styles: { position: 'sticky' },
        mobileStyles: { position: '' }
      })
    );
    expect(desktop.position).toBe('sticky');
    expect(pick(mobile)).toEqual({
      position: 'relative',
      top: 'auto',
      alignSelf: 'auto',
      zIndex: 'auto'
    });
  });

  it('keeps the row alignment of a container sticky on desktop only', () => {
    const { mobile } = containerStyles(
      containerNode({
        styles: { position: 'sticky', layout: 'center' },
        width: '200px',
        mobileStyles: { position: '' }
      })
    );
    expect(mobile.alignSelf).toBe('center');
  });

  it('sticks on mobile only, with its own offset', () => {
    const { desktop, mobile } = containerStyles(
      containerNode({ mobileStyles: { position: 'sticky', sticky_top: 8 } })
    );
    expect(pick(desktop)).toEqual({
      position: 'relative',
      top: 'auto',
      alignSelf: 'auto',
      zIndex: 'auto'
    });
    expect(pick(mobile)).toEqual({
      position: 'sticky',
      top: '8px',
      alignSelf: 'flex-start',
      zIndex: FORM_Z_INDEX
    });
  });

  it('takes a mobile offset under a desktop sticky', () => {
    const { desktop, mobile } = containerStyles(
      containerNode({
        styles: { position: 'sticky', sticky_top: 40 },
        mobileStyles: { sticky_top: 4 }
      })
    );
    expect(desktop.top).toBe('40px');
    expect(mobile.position).toBe('sticky');
    expect(mobile.top).toBe('4px');
  });

  it('is static in the editor', () => {
    const { desktop, mobile } = containerStyles(
      editorNode(containerNode({ styles: { position: 'sticky' } }))
    );
    expect(pick(desktop)).toEqual({});
    expect(pick(mobile)).toEqual({});
  });

  it.each([
    ['not positioned', {}],
    ['fixed', { position: 'fixed' }]
  ])('adds nothing to a container that is %s', (_, styles) => {
    const { desktop, mobile } = containerStyles(containerNode({ styles }));
    expect(pick(desktop)).toEqual({});
    expect(pick(mobile)).toEqual({});
  });
});

describe('StyledContainer sticky rendering', () => {
  const { ResizeObserver } = globalThis as any;
  beforeAll(() => {
    (globalThis as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
  });
  afterAll(() => {
    (globalThis as any).ResizeObserver = ResizeObserver;
  });

  const renderContainer = (node: any) =>
    render(
      <StyledContainer node={node} breakpoint={BREAKPOINT}>
        <span>Summary</span>
      </StyledContainer>
    ).container;

  it('sticks the container itself, with no fixed copy or placeholder', () => {
    const container = renderContainer(
      containerNode({ styles: { position: 'sticky' } })
    );
    const containers = container.querySelectorAll('.styled-container');
    expect(containers).toHaveLength(1);
    expect(getComputedStyle(containers[0]).position).toBe('sticky');
    expect(getComputedStyle(containers[0]).visibility).not.toBe('hidden');
    expect(containers[0]).toHaveTextContent('Summary');
  });

  it('still renders a fixed container as a fixed copy over a placeholder', () => {
    const container = renderContainer(
      containerNode({ styles: { position: 'fixed' } })
    );
    const [fixedCopy, placeholder] = Array.from(
      container.querySelectorAll('.styled-container')
    );
    expect(getComputedStyle(fixedCopy).position).toBe('fixed');
    expect(getComputedStyle(fixedCopy).zIndex).toBe(String(FORM_Z_INDEX + 1));
    expect(fixedCopy).toHaveTextContent('Summary');
    expect(getComputedStyle(placeholder).visibility).toBe('hidden');
    expect(placeholder).not.toHaveTextContent('Summary');
  });
});
