import React from 'react';
import {
  createTextFieldElement,
  createTextFieldProps,
  createStatefulAcceptHandler,
  getMockFieldValue,
  resetMockFieldValue,
  setMockFieldValue
} from './test-utils';
import { render, screen, fireEvent, act } from '@testing-library/react';
import TextField from '../index';

describe('TextField - Base Functionality', () => {
  const input = () => screen.getByLabelText('Test field') as HTMLInputElement;

  beforeEach(() => {
    jest.clearAllMocks();
    resetMockFieldValue();
  });

  describe('Basic Rendering', () => {
    it('renders TextField component with default props', () => {
      const element = createTextFieldElement('text_field');
      const props = createTextFieldProps(element);

      render(<TextField {...props} />);

      expect(screen.getByRole('textbox')).toBeTruthy();
      expect(screen.getByText('Test Label')).toBeTruthy();
    });

    it('renders with disabled state', () => {
      const element = createTextFieldElement('text_field');
      const props = createTextFieldProps(element);

      render(<TextField {...props} disabled />);

      expect(input().hasAttribute('disabled')).toBe(true);
    });
  });

  describe('Text Field Processing', () => {
    it('handles basic text input', () => {
      const mockOnAccept = createStatefulAcceptHandler();
      const element = createTextFieldElement('text_field');
      const props = createTextFieldProps(element);

      render(<TextField {...props} onAccept={mockOnAccept} />);

      act(() => {
        const inputElement = input();
        fireEvent.focus(inputElement);
        fireEvent.input(inputElement, { target: { value: 'Hello World' } });
        fireEvent.blur(inputElement);
      });

      expect(getMockFieldValue()).toBe('Hello World');
      expect(mockOnAccept).toHaveBeenCalledWith(
        'Hello World',
        expect.anything(),
        expect.anything()
      );

      expect(input().value).toBe('Hello World');
    });

    it('converts accented input before applying a letters-only mask', () => {
      const element = createTextFieldElement('text_field', {
        allowed_characters: 'letters'
      });
      render(
        <TextField
          {...createTextFieldProps(element)}
          formSettings={{ asciiOnly: true }}
          onAccept={createStatefulAcceptHandler()}
        />
      );
      fireEvent.input(input(), { target: { value: 'Sãoİstanbul' } });
      expect(getMockFieldValue()).toBe('SaoIstanbul');
      expect(input().value).toBe('SaoIstanbul');
    });

    it('handles constrained text input - letters only', () => {
      const mockOnAccept = createStatefulAcceptHandler();
      const element = createTextFieldElement('text_field', {
        allowed_characters: 'letters'
      });
      const props = createTextFieldProps(element);

      render(<TextField {...props} onAccept={mockOnAccept} />);

      act(() => {
        const inputElement = input();
        fireEvent.focus(inputElement);
        fireEvent.input(inputElement, { target: { value: 'Hello123World' } });
        fireEvent.blur(inputElement);
      });

      expect(getMockFieldValue()).toBe('HelloWorld');
      expect(mockOnAccept).toHaveBeenCalledWith(
        'HelloWorld',
        expect.anything(),
        expect.anything()
      );

      expect(input().value).toBe('HelloWorld');
    });

    it('handles constrained text input - digits only', () => {
      const mockOnAccept = createStatefulAcceptHandler();
      const element = createTextFieldElement('text_field', {
        allowed_characters: 'digits'
      });
      const props = createTextFieldProps(element);

      render(<TextField {...props} onAccept={mockOnAccept} />);

      act(() => {
        const inputElement = input();
        fireEvent.focus(inputElement);
        fireEvent.input(inputElement, { target: { value: 'abc123def456' } });
        fireEvent.blur(inputElement);
      });

      expect(getMockFieldValue()).toBe('123456');
      expect(mockOnAccept).toHaveBeenCalledWith(
        '123456',
        expect.anything(),
        expect.anything()
      );

      expect(input().value).toBe('123456');
      expect(input().getAttribute('inputMode')).toBe('numeric');
    });

    it('handles prefix and suffix', () => {
      const mockOnAccept = createStatefulAcceptHandler();
      const element = createTextFieldElement('text_field', {
        prefix: 'Mr. ',
        suffix: ' Jr.'
      });
      const props = createTextFieldProps(element);

      render(<TextField {...props} onAccept={mockOnAccept} />);

      act(() => {
        const inputElement = input();
        fireEvent.focus(inputElement);
        fireEvent.input(inputElement, { target: { value: 'John' } });
        fireEvent.blur(inputElement);
      });

      expect(getMockFieldValue()).toBe('John');
      expect(mockOnAccept).toHaveBeenCalledWith(
        'John',
        expect.anything(),
        expect.anything()
      );

      expect(input().value).toBe('Mr. John Jr.');
    });
  });

  describe('Filler input vs mask sync', () => {
    const undoByKeyboard = () =>
      fireEvent.keyDown(input(), { key: 'z', keyCode: 90, metaKey: true });
    const undoByBrowser = () =>
      input().dispatchEvent(
        new InputEvent('beforeinput', {
          inputType: 'historyUndo',
          bubbles: true,
          cancelable: true
        })
      );

    it.each([
      ['keyboard', undoByKeyboard],
      ['browser', undoByBrowser]
    ])(
      'reports a %s undo of a value logic set as filler input',
      (_source, undo) => {
        const element = createTextFieldElement('text_field');
        const onAccept = createStatefulAcceptHandler();
        const props = createTextFieldProps(element, { onAccept });
        const { rerender } = render(<TextField {...props} />);
        setMockFieldValue('logic');
        rerender(<TextField {...props} element={{ ...element }} />);
        onAccept.mockClear();

        act(() => {
          input().focus();
          undo();
        });

        expect(input().value).toBe('');
        expect(onAccept).toHaveBeenLastCalledWith('', expect.anything(), {
          isMaskSync: false
        });
      }
    );
  });
});
