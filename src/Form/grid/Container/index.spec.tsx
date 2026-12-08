import { render } from '@testing-library/react';
import { Container } from '.';

// Records the props the real container would register dirty state under
jest.mock(
  '../../../elements/components/DocumentEditor/DocumentEditorContainer',
  () => ({
    __esModule: true,
    default: ({ containerId, formId }: any) => (
      <div
        data-testid='docx-editor'
        data-container-id={containerId}
        data-form-id={formId}
      />
    )
  })
);

const docxNode = {
  id: 'container-1',
  key: 'container-1',
  type: 'container',
  isElement: false,
  parent: { styles: { height: 'fit', axis: 'column' } },
  children: [],
  properties: { document_editor: true },
  styles: {
    axis: 'column',
    content_responsive: false,
    height: 200,
    height_unit: 'px',
    width: 'fill',
    width_unit: 'fill'
  }
};

describe('Container document editor wiring', () => {
  // docxDirtyRegistry is keyed by the same id the Form guards Next/Back with,
  // so the editor must be handed the form instance id, not the form's key.
  it('passes the form instance id down as the editor formId', () => {
    const { getByTestId } = render(
      <Container
        node={docxNode}
        viewport='desktop'
        form={{
          formInstanceId: 'internal-form-id',
          formSettings: { mobileBreakpoint: 480 }
        }}
      />
    );

    const editor = getByTestId('docx-editor');
    expect(editor).toHaveAttribute('data-form-id', 'internal-form-id');
    expect(editor).toHaveAttribute('data-container-id', 'container-1');
  });
});

describe('Container DOM naming', () => {
  it.each([
    ['container-1', 'container-1'],
    ['Contact @ details #1 🎉', 'Contact_details_1']
  ])('names a container with key %p as %p', (key, name) => {
    const { container } = render(
      <Container
        node={{ ...docxNode, key, properties: {} }}
        viewport='desktop'
        form={{
          formInstanceId: 'internal-form-id',
          formSettings: { mobileBreakpoint: 480 }
        }}
      />
    );
    expect(container.querySelector(`[name="${name}"]`)).toBeTruthy();
  });
});

describe('Container selected state', () => {
  const clickableNode = {
    ...docxNode,
    key: 'card',
    properties: { actions: [{ type: 'store_field_value' }] },
    styles: {
      ...docxNode.styles,
      hover_background_color: 'ABCDEFFF',
      selected_background_color: '123456FF'
    }
  };
  // Emotion inserts rules with insertRule, so read them off the stylesheets
  const styleText = () =>
    // eslint-disable-next-line no-restricted-globals
    [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
      .join('\n');
  const renderCard = (selected: boolean) =>
    render(
      <Container
        node={clickableNode}
        viewport='desktop'
        selected={selected}
        form={{
          formInstanceId: 'internal-form-id',
          formSettings: { mobileBreakpoint: 480 },
          logicRules: []
        }}
      />
    );

  it('applies the hover style to an unselected container', () => {
    const { container } = renderCard(false);
    const cls = (container.firstChild as HTMLElement).className
      .split(' ')
      .find((c) => c.startsWith('css-'));
    expect(styleText()).toMatch(
      new RegExp(`${cls}:hover\\s*\\{[^}]*#abcdefff`, 'i')
    );
  });

  it('keeps the selected style under the pointer', () => {
    const { container } = renderCard(true);
    const cls = (container.firstChild as HTMLElement).className
      .split(' ')
      .find((c) => c.startsWith('css-'));
    const css = styleText();
    expect(css).toMatch(new RegExp(`${cls}\\s*\\{[^}]*#123456ff`, 'i'));
    expect(css).not.toMatch(new RegExp(`${cls}:hover`, 'i'));
  });
});
