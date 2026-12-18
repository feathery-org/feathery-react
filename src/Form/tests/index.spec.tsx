import {
  BrowserMod,
  CheckButtonActionMod,
  ClientMod,
  FieldHelperMod,
  FormHelperMod,
  GridMod,
  HideAndRepeatsMod,
  StepHelperMod,
  ValidationMod
} from './testMocks';
import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor
} from '@testing-library/react';
import { JSForm } from '..';
import FeatheryClient from '../../utils/featheryClient';
import internalState from '../../utils/internalState';
import { fieldValues } from '../../utils/init';
import {
  _clearDocxDirtyRegistry,
  hasDirtyDocxEditors,
  setDocxEditorDirty,
  UNSAVED_DOCX_MESSAGE
} from '../../elements/components/DocxEditor/docxDirtyRegistry';
import { hasUnsavedWork, setUnsavedWork } from '../../utils/unsavedWork';
import {
  getFieldsSetOnlyByLogic,
  markFieldsSetByLogic,
  resetFieldValueSources
} from '../../utils/fieldValueSources';
import {
  ACTION_ADD_REPEATED_ROW,
  ACTION_REMOVE_REPEATED_ROW,
  ACTION_STORE_FIELD
} from '../../utils/elementActions';

let originalFetchForm: any;

beforeAll(() => {
  originalFetchForm = FeatheryClient.prototype.fetchForm;
});

afterEach(() => {
  jest.clearAllMocks();
  cleanup();

  // Reset useCheckButtonAction refs
  CheckButtonActionMod._spies.buttonActionStateRef.current = null;
  CheckButtonActionMod._spies.setButtonLoaderRef.current = jest.fn();
  GridMod._spies.actions = [];
  GridMod._spies.submit = false;
  GridMod._spies.form = null;
  FieldHelperMod._spies.formattedFields = {};
  FieldHelperMod.formatStepFields.mockImplementation(() =>
    Object.fromEntries(
      Object.entries(FieldHelperMod._spies.formattedFields).map(
        ([key, value]: any) => [key, { ...value }]
      )
    )
  );
  HideAndRepeatsMod._spies.visiblePositions = {};
  ClientMod._spies.state.steps = null;
  ValidationMod._spies.invalid = false;
  ValidationMod.storeAlignedSliderValues.mockImplementation(
    (_step: any, positions: any) => ({
      visiblePositions: positions,
      restore: ValidationMod._spies.restoreSliderValues
    })
  );
  BrowserMod._spies.confirm.mockReset();
  BrowserMod._spies.history.state = null;
  BrowserMod._spies.history.go.mockReset();
  BrowserMod._spies.history.pushState.mockClear();
  BrowserMod._spies.history.replaceState.mockClear();
  BrowserMod._spies.location.href = 'https://example.com/';
  _clearDocxDirtyRegistry();

  // Restore FeatheryClient prototype if a test overrode it
  FeatheryClient.prototype.fetchForm = originalFetchForm;
});

describe('validation feedback navigation', () => {
  const originalValidate =
    ValidationMod.validateElements.getMockImplementation();

  afterEach(() => {
    ValidationMod.validateElements
      .mockReset()
      .mockImplementation(originalValidate);
    jest.restoreAllMocks();
    delete (internalState as any)['iid-validation-feedback'];
    delete fieldValues.edited;
  });

  it.each(['inline', 'html5'])(
    'honors %s validation when scrolling and revalidating current visibility',
    async (errorType) => {
      jest
        .spyOn(FormHelperMod, 'mapFormSettingsResponse')
        .mockReturnValue({ errorType });
      const expectedScrolls = errorType === 'inline' ? 1 : 0;
      jest.spyOn(FormHelperMod, 'isElementInViewport').mockReturnValue(false);
      const publishErrors = ({ setInlineErrors }: any) => {
        const inlineErrors = { missing: { message: 'Required' } };
        setInlineErrors(inlineErrors);
        return { invalid: true, inlineErrors };
      };
      ValidationMod.validateElements
        .mockImplementationOnce(publishErrors)
        .mockImplementationOnce(publishErrors);
      const instanceId = 'iid-validation-feedback';
      (internalState as any)[instanceId] = { inlineErrors: {} };

      render(
        <JSForm formId='f1' _internalId={instanceId}>
          <input data-testid='missing' data-feathery-error-id='missing-error' />
          <span id='missing-error' data-feathery-error-label='Name'>
            Required
          </span>
          <input data-testid='typing' />
        </JSForm>
      );
      await screen.findByTestId('btn');
      // Finish the initial step effects before attempting submission.
      await act(async () => {});
      const missingField = screen.getByTestId('missing');
      missingField.scrollIntoView = jest.fn();

      await act(async () => {
        await GridMod._spies.form.runElementActions({
          actions: [],
          element: { id: 'b1', properties: {} },
          elementType: 'button',
          submit: true
        });
      });
      expect(missingField.scrollIntoView).toHaveBeenCalledTimes(
        expectedScrolls
      );
      expect(missingField.closest('form')?.noValidate).toBe(
        errorType === 'inline'
      );
      expect(ClientMod._spies.submitStep).not.toHaveBeenCalled();
      const announcement =
        errorType === 'inline' ? screen.getByRole('status') : null;
      if (announcement) {
        expect(announcement).toHaveAttribute('aria-live', 'polite');
        expect(announcement).toHaveTextContent('Name: Required');
      } else expect(screen.queryByRole('status')).not.toBeInTheDocument();
      const typingField = screen.getByTestId('typing');
      typingField.focus();
      const currentVisibility = { missing: [false] };
      HideAndRepeatsMod._spies.visiblePositions = currentVisibility;
      act(() => GridMod._spies.form.updateFieldValues({ edited: 'filled' }));

      expect(ValidationMod.validateElements).toHaveBeenLastCalledWith(
        expect.objectContaining({
          visiblePositions: currentVisibility,
          reportNativeErrors: false
        })
      );
      expect(missingField.scrollIntoView).toHaveBeenCalledTimes(
        expectedScrolls
      );
      expect(typingField).toHaveFocus();
      if (announcement) expect(announcement).toBeEmptyDOMElement();
    }
  );
});

describe('field value sources', () => {
  beforeEach(() => resetFieldValueSources());

  afterEach(() => {
    jest.restoreAllMocks();
    delete fieldValues.approved;
    delete fieldValues.country;
    delete fieldValues.options;
    delete fieldValues.guests;
    delete (internalState as any)['iid-repeat-row'];
  });

  it('counts a store-field button as a non-logic write of a field logic set', async () => {
    render(<JSForm formId='f1' _internalId='iid-store-field' />);
    await screen.findByTestId('btn');
    markFieldsSetByLogic(['approved']);

    await act(async () => {
      await GridMod._spies.form.runElementActions({
        actions: [
          {
            type: ACTION_STORE_FIELD,
            custom_store_field_key: 'approved',
            custom_store_value: true
          }
        ],
        element: { id: 'b1', properties: {} },
        elementType: 'button',
        submit: false
      });
    });

    expect(getFieldsSetOnlyByLogic(['approved'])).toEqual([]);
  });

  it('counts writes that bypass changeValue, such as a checkbox group or an address pick', async () => {
    render(<JSForm formId='f1' _internalId='iid-direct-write' />);
    await screen.findByTestId('btn');
    markFieldsSetByLogic(['country', 'options', 'untouched']);

    act(() => {
      GridMod._spies.form.updateFieldValues({ country: 'CA', options: ['b'] });
    });

    expect(
      getFieldsSetOnlyByLogic(['country', 'options', 'untouched'])
    ).toEqual(['untouched']);
  });

  it('counts a filler who enters the value logic already set', async () => {
    render(<JSForm formId='f1' _internalId='iid-same-value' />);
    await screen.findByTestId('btn');
    fieldValues.country = 'US';
    markFieldsSetByLogic(['country']);

    act(() => {
      GridMod._spies.form.updateFieldValues({ country: 'US' });
    });

    expect(getFieldsSetOnlyByLogic(['country'])).toEqual([]);
  });

  it('leaves a field logic set as set by logic when a hide-if rule resets it', async () => {
    jest
      .spyOn(FormHelperMod, 'mapFormSettingsResponse')
      .mockReturnValue({ clearHideIfFields: true });
    jest
      .spyOn(FieldHelperMod, 'getFieldValue')
      .mockReturnValue({ value: 'yes', valueList: undefined });
    ClientMod._spies.state.steps = [
      {
        key: 'step-1',
        id: 's1',
        servar_fields: [
          {
            id: 'field-0',
            position: [0],
            properties: {},
            servar: {
              id: 'servar-0',
              key: 'approved',
              type: 'text_field',
              metadata: {}
            }
          }
        ],
        buttons: [],
        next_conditions: []
      }
    ];
    HideAndRepeatsMod._spies.visiblePositions = { k: [false] };
    markFieldsSetByLogic(['approved']);

    render(<JSForm formId='f1' _internalId='iid-hide-if-reset' />);
    await screen.findByTestId('btn');

    expect(fieldValues.approved).toBe('');
    expect(getFieldsSetOnlyByLogic(['approved'])).toEqual(['approved']);
  });

  it('leaves a field logic set as set by logic when a change opts out of marking', async () => {
    render(<JSForm formId='f1' _internalId='iid-unmarked-change' />);
    await screen.findByTestId('btn');
    markFieldsSetByLogic(['country']);
    const field = { servar: { key: 'country', type: 'text_field' } };

    act(() => {
      GridMod._spies.form.changeValue('CA', field, null, {
        markSetOutsideLogic: false
      });
    });

    expect(fieldValues.country).toBe('CA');
    expect(getFieldsSetOnlyByLogic(['country'])).toEqual(['country']);
  });

  it.each([
    [ACTION_ADD_REPEATED_ROW, ['logic'], ['logic', '']],
    [ACTION_REMOVE_REPEATED_ROW, ['logic', 'second'], ['logic']]
  ])(
    'leaves a repeated field logic set as set by logic after %s',
    async (actionType, initialValues, expectedValues) => {
      const RepeatMod = jest.requireMock('../../utils/repeat');
      const container = { id: 'guests-container' };
      jest.spyOn(RepeatMod, 'getContainerById').mockReturnValue(container);
      jest.spyOn(RepeatMod, 'getFieldsInRepeat').mockReturnValue([
        { servar: { key: 'guests', type: 'text_field' } }
      ]);
      (internalState as any)['iid-repeat-row'] = {
        updateFieldOptions: jest.fn()
      };

      render(<JSForm formId='f1' _internalId='iid-repeat-row' />);
      await screen.findByTestId('btn');
      fieldValues.guests = initialValues;
      markFieldsSetByLogic(['guests']);

      await act(async () => {
        await GridMod._spies.form.runElementActions({
          actions: [{ type: actionType, repeat_container: container.id }],
          element: { id: 'b1', properties: {}, repeat: 1 },
          elementType: 'button',
          submit: false
        });
      });

      expect(fieldValues.guests).toEqual(expectedValues);
      expect(getFieldsSetOnlyByLogic(['guests'])).toEqual(['guests']);
    }
  );
});

describe('submit field snapshot', () => {
  const setSubmitFields = (fieldKeys: string[]) => {
    ClientMod._spies.state.steps = [
      {
        key: 'step-1',
        id: 's1',
        servar_fields: fieldKeys.map((key, index) => ({
          id: `field-${index}`,
          position: [index],
          properties: {},
          servar: {
            id: `servar-${index}`,
            key,
            type: 'text_field',
            metadata: {}
          }
        })),
        buttons: [],
        next_conditions: []
      }
    ];
  };

  const formattedField = (value: string, displayText: string, index = 0) => ({
    value,
    type: 'text_field',
    displayText,
    position: [index]
  });

  it('persists field updates made by awaited before-submit logic', async () => {
    setSubmitFields(['TextField']);
    FieldHelperMod._spies.formattedFields = {
      TextField: formattedField('before-rule', 'Text field')
    };
    GridMod._spies.submit = true;
    (internalState as any)['iid-submit-refresh'] = { inlineErrors: {} };
    const onSubmit = jest.fn(async () => {
      FieldHelperMod._spies.formattedFields.TextField.value = 'after-rule';
    });

    render(
      <JSForm
        formId='f1'
        _internalId='iid-submit-refresh'
        onSubmit={onSubmit}
      />
    );
    await screen.findByTestId('btn');
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);

    await waitFor(() =>
      expect(ClientMod._spies.submitStep).toHaveBeenCalledWith(
        [{ key: 'TextField', text_field: 'after-rule' }],
        expect.objectContaining({ id: 's1' }),
        false
      )
    );
    delete (internalState as any)['iid-submit-refresh'];
  });

  it('uses visibility recomputed after awaited submit logic', async () => {
    setSubmitFields(['FieldA', 'FieldB']);
    const beforeLogicVisibility = { before: [true] };
    const afterLogicVisibility = { after: [true] };
    // What hide-if rules show once the sliders store their settled values
    const settledVisibility = { settled: [true] };
    HideAndRepeatsMod._spies.visiblePositions = beforeLogicVisibility;
    ValidationMod.storeAlignedSliderValues.mockImplementation(
      (_step: any, positions: any) => ({
        visiblePositions:
          positions === afterLogicVisibility ? settledVisibility : positions,
        restore: ValidationMod._spies.restoreSliderValues
      })
    );
    FieldHelperMod.formatStepFields.mockImplementation(
      (_step: any, currentVisibility: any) =>
        currentVisibility === settledVisibility
          ? {
              FieldA: formattedField('a', 'Field A'),
              FieldB: formattedField('b', 'Field B', 1)
            }
          : {
              FieldA: formattedField('a', 'Field A')
            }
    );
    GridMod._spies.submit = true;
    (internalState as any)['iid-submit-visibility'] = { inlineErrors: {} };
    const onSubmit = jest.fn(async () => {
      HideAndRepeatsMod._spies.visiblePositions = afterLogicVisibility;
    });

    render(
      <JSForm
        formId='f1'
        _internalId='iid-submit-visibility'
        onSubmit={onSubmit}
      />
    );
    await screen.findByTestId('btn');
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

    expect(ValidationMod.validateElements).toHaveBeenLastCalledWith(
      expect.objectContaining({
        visiblePositions: afterLogicVisibility,
        internalId: 'iid-submit-visibility'
      })
    );
    // Sliders store their settled values from the same visibility, and the
    // snapshot takes what hide-if rules show with them
    const store = ValidationMod.storeAlignedSliderValues;
    expect(store).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 's1' }),
      afterLogicVisibility,
      'iid-submit-visibility'
    );
    expect(FieldHelperMod.formatStepFields).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 's1' }),
      settledVisibility,
      false
    );
    expect(store.mock.invocationCallOrder.at(-1)).toBeLessThan(
      FieldHelperMod.formatStepFields.mock.invocationCallOrder.at(-1)
    );
    expect(ClientMod._spies.submitStep).toHaveBeenCalledWith(
      [
        { key: 'FieldA', text_field: 'a' },
        { key: 'FieldB', text_field: 'b' }
      ],
      expect.objectContaining({ id: 's1' }),
      false
    );
    // The submit went through, so the stored values stay
    expect(ValidationMod._spies.restoreSliderValues).not.toHaveBeenCalled();
    delete (internalState as any)['iid-submit-visibility'];
  });

  it('revalidates values changed while submit logic is awaited', async () => {
    setSubmitFields(['TextField']);
    FieldHelperMod._spies.formattedFields = {
      TextField: formattedField('valid-before-rule', 'Text field')
    };
    GridMod._spies.submit = true;
    (internalState as any)['iid-submit-revalidate'] = { inlineErrors: {} };
    const onSubmit = jest.fn(async () => {
      ValidationMod._spies.invalid = true;
    });

    render(
      <JSForm
        formId='f1'
        _internalId='iid-submit-revalidate'
        onSubmit={onSubmit}
      />
    );
    await screen.findByTestId('btn');
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

    expect(ValidationMod.validateElements).toHaveBeenCalledTimes(2);
    // Sliders settle once before validating; the blocked submit restores them
    expect(ValidationMod.storeAlignedSliderValues).toHaveBeenCalledTimes(1);
    expect(ValidationMod._spies.restoreSliderValues).toHaveBeenCalledTimes(1);
    expect(ClientMod._spies.submitStep).not.toHaveBeenCalled();
    delete (internalState as any)['iid-submit-revalidate'];
  });

  it('settles sliders before validation and navigation read them', async () => {
    setSubmitFields(['TextField']);
    FieldHelperMod._spies.formattedFields = {
      TextField: formattedField('value', 'Text field')
    };
    GridMod._spies.submit = true;
    GridMod._spies.actions = [{ type: 'next' }];

    // Settling can change hide-if visibility, which validation and the
    // snapshot must both use
    const settledVisibility = { settled: [true] };
    ValidationMod.storeAlignedSliderValues.mockImplementationOnce(() => ({
      visiblePositions: settledVisibility,
      restore: ValidationMod._spies.restoreSliderValues
    }));

    render(<JSForm formId='f1' _internalId='iid-submit-settle' />);
    await screen.findByTestId('btn');
    StepHelperMod.nextStepKey.mockClear();
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [{ type: 'next' }], submit: true },
        repeat: 0
      });
    });

    const [store] =
      ValidationMod.storeAlignedSliderValues.mock.invocationCallOrder;
    expect(store).toBeLessThan(
      ValidationMod.validateElements.mock.invocationCallOrder[0]
    );
    expect(store).toBeLessThan(
      StepHelperMod.nextStepKey.mock.invocationCallOrder[0]
    );
    expect(ValidationMod.validateElements).toHaveBeenCalledWith(
      expect.objectContaining({ visiblePositions: settledVisibility })
    );
    expect(FieldHelperMod.formatStepFields).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 's1' }),
      settledVisibility,
      false
    );
    expect(ClientMod._spies.submitStep).toHaveBeenCalled();
    expect(ValidationMod._spies.restoreSliderValues).not.toHaveBeenCalled();
  });

  // A blocked submit puts back slider answers the sliders can't show, so the
  // step renders the fields the shown values reveal
  it('renders visibility with slider values settled', async () => {
    const settle = ValidationMod.getSettledVisiblePositions;
    const original = settle.getMockImplementation();
    const settledVisibility = { settled: [true] };
    settle.mockImplementation(() => settledVisibility);
    try {
      render(<JSForm formId='f1' _internalId='iid-render-settled' />);
      await screen.findByTestId('btn');
      expect(GridMod._spies.form.visiblePositions).toBe(settledVisibility);
    } finally {
      settle.mockImplementation(original);
    }
  });

  it('puts slider answers back when submit logic blocks the submit', async () => {
    setSubmitFields(['TextField']);
    GridMod._spies.submit = true;
    (internalState as any)['iid-submit-logic-invalid'] = { inlineErrors: {} };
    // The rule sets a field error, which the check after it reports as invalid
    const onSubmit = jest.fn(async () => {
      FormHelperMod.setFormElementError.mockResolvedValueOnce(true);
    });

    render(
      <JSForm
        formId='f1'
        _internalId='iid-submit-logic-invalid'
        onSubmit={onSubmit}
      />
    );
    await screen.findByTestId('btn');
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

    expect(onSubmit).toHaveBeenCalled();
    expect(ValidationMod._spies.restoreSliderValues).toHaveBeenCalledTimes(1);
    expect(ClientMod._spies.submitStep).not.toHaveBeenCalled();
    delete (internalState as any)['iid-submit-logic-invalid'];
  });

  it('puts slider answers back when payment setup blocks the submit', async () => {
    setSubmitFields(['Card']);
    ClientMod._spies.state.steps[0].servar_fields[0].servar.type =
      'payment_method';
    const StripeMod: any = jest.requireMock('../../integrations/stripe');
    StripeMod.setupPaymentMethod.mockResolvedValueOnce({
      errorMessage: 'Card declined',
      errorField: { servar: { key: 'Card', type: 'payment_method' } }
    });
    GridMod._spies.submit = true;
    (internalState as any)['iid-submit-payment'] = { inlineErrors: {} };

    render(<JSForm formId='f1' _internalId='iid-submit-payment' />);
    await screen.findByTestId('btn');
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

    expect(StripeMod.setupPaymentMethod).toHaveBeenCalled();
    expect(ValidationMod._spies.restoreSliderValues).toHaveBeenCalledTimes(1);
    expect(ClientMod._spies.submitStep).not.toHaveBeenCalled();
    delete (internalState as any)['iid-submit-payment'];
  });

  // Stripe syncs mapped fields from the stored values, so a purchase stores the
  // settled slider values, and puts them back if it fails
  it.each([
    ['puts slider answers back when a purchase fails', true],
    ['keeps stored slider answers when a purchase succeeds', false]
  ])('%s', async (_: string, fails: boolean) => {
    const StripeMod: any = jest.requireMock('../../integrations/stripe');
    StripeMod.purchaseCart.mockResolvedValueOnce(
      fails ? { errorMessage: 'Card declined', errorField: { id: 'b1' } } : null
    );

    render(<JSForm formId='f1' _internalId='iid-purchase' />);
    await screen.findByTestId('btn');
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [{ type: 'purchase_products' }] },
        repeat: 0
      });
    });

    expect(StripeMod.purchaseCart).toHaveBeenCalled();
    const store = ValidationMod.storeAlignedSliderValues;
    expect(store).toHaveBeenCalledTimes(1);
    expect(store.mock.invocationCallOrder[0]).toBeLessThan(
      StripeMod.purchaseCart.mock.invocationCallOrder[0]
    );
    expect(ValidationMod._spies.restoreSliderValues).toHaveBeenCalledTimes(
      fails ? 1 : 0
    );
  });

  it('does not take a second snapshot when no submit logic runs', async () => {
    setSubmitFields(['TextField']);
    FieldHelperMod._spies.formattedFields = {
      TextField: formattedField('unchanged', 'Text field')
    };
    GridMod._spies.submit = true;
    // What hide-if rules show once the sliders store their settled values
    const settledVisibility = { settled: [true] };
    ValidationMod.storeAlignedSliderValues.mockReturnValue({
      visiblePositions: settledVisibility,
      restore: ValidationMod._spies.restoreSliderValues
    });

    render(<JSForm formId='f1' _internalId='iid-submit-no-logic' />);
    await screen.findByTestId('btn');
    const snapshotsBeforeClick =
      FieldHelperMod.formatStepFields.mock.calls.length;
    await act(async () => {
      await GridMod._spies.form.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

    expect(
      FieldHelperMod.formatStepFields.mock.calls.length - snapshotsBeforeClick
    ).toBe(1);
    expect(FieldHelperMod.formatStepFields).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 's1' }),
      settledVisibility,
      false
    );
  });
});

describe('docx discard navigation boundary', () => {
  const clickTrigger = async () =>
    fireEvent.click(await screen.findByTestId('btn'));

  // Editors register dirty state under the id the grid hands them, which must
  // match the id the Next/Back guard and browser history guard look up.
  it('renders the grid with the same form id the guard checks', async () => {
    render(<JSForm formId='f1' _internalId='iid-docx-key' />);
    await screen.findByTestId('btn');

    expect(GridMod._spies.form.formInstanceId).toBe('iid-docx-key');
  });

  it('prompts once when a Next action is about to run', async () => {
    BrowserMod._spies.confirm.mockReturnValue(true);
    GridMod._spies.actions = [{ type: 'next' }];
    setDocxEditorDirty('iid-docx-next', 'document-container-a', true);

    render(<JSForm formId='f1' _internalId='iid-docx-next' />);
    await clickTrigger();

    await waitFor(() =>
      expect(BrowserMod._spies.confirm).toHaveBeenCalledTimes(1)
    );
  });

  it('stops Next navigation when discarding docx changes is declined', async () => {
    BrowserMod._spies.confirm.mockReturnValue(false);
    GridMod._spies.actions = [{ type: 'next' }];
    setDocxEditorDirty('iid-docx-stay', 'document-container-a', true);

    render(<JSForm formId='f1' _internalId='iid-docx-stay' />);
    await clickTrigger();

    await waitFor(() =>
      expect(BrowserMod._spies.confirm).toHaveBeenCalledTimes(1)
    );
    expect(hasDirtyDocxEditors('iid-docx-stay')).toBe(true);
    expect(screen.getByTestId('btn')).toBeInTheDocument();
  });

  it('does not prompt when validation blocks the step before Next runs', async () => {
    BrowserMod._spies.confirm.mockReturnValue(true);
    ValidationMod._spies.invalid = true;
    GridMod._spies.actions = [{ type: 'next' }];
    GridMod._spies.submit = true;
    setDocxEditorDirty('iid-docx-invalid', 'document-container-a', true);

    render(<JSForm formId='f1' _internalId='iid-docx-invalid' />);
    await clickTrigger();

    await act(async () => {});
    expect(BrowserMod._spies.confirm).not.toHaveBeenCalled();
    expect(hasDirtyDocxEditors('iid-docx-invalid')).toBe(true);
    // A failed submit puts slider answers back as the user left them
    expect(ValidationMod._spies.restoreSliderValues).toHaveBeenCalledTimes(1);
  });

  it('does not prompt for actions that stay on the current step', async () => {
    BrowserMod._spies.confirm.mockReturnValue(true);
    GridMod._spies.actions = [
      { type: 'url', url: 'https://example.com/next', open_tab: false }
    ];
    setDocxEditorDirty('iid-docx-url', 'document-container-a', true);

    render(<JSForm formId='f1' _internalId='iid-docx-url' />);
    await clickTrigger();

    await waitFor(() =>
      expect(BrowserMod._spies.location.href).toBe('https://example.com/next')
    );
    // Full-page exits stay on the browser's own beforeunload warning
    expect(BrowserMod._spies.confirm).not.toHaveBeenCalled();
    expect(hasDirtyDocxEditors('iid-docx-url')).toBe(true);
  });
});

describe('unsaved work navigation boundary', () => {
  const clickTrigger = async () =>
    fireEvent.click(await screen.findByTestId('btn'));

  // The document editor is no longer the only element that can hold unsaved
  // work; a spreadsheet table registers with the same registry.
  it('prompts for any registered source, not just the docx editor', async () => {
    BrowserMod._spies.confirm.mockReturnValue(true);
    GridMod._spies.actions = [{ type: 'next' }];
    setUnsavedWork('iid-table-next', 'table:t1', 'Table has unsaved changes.');

    render(<JSForm formId='f1' _internalId='iid-table-next' />);
    await clickTrigger();

    await waitFor(() =>
      expect(BrowserMod._spies.confirm).toHaveBeenCalledWith(
        'Table has unsaved changes.'
      )
    );
  });

  it('stops Back navigation when the user declines', async () => {
    BrowserMod._spies.confirm.mockReturnValue(false);
    GridMod._spies.actions = [{ type: 'back' }];
    setUnsavedWork('iid-table-back', 'table:t1', 'Table has unsaved changes.');

    render(<JSForm formId='f1' _internalId='iid-table-back' />);
    await clickTrigger();

    await waitFor(() =>
      expect(BrowserMod._spies.confirm).toHaveBeenCalledTimes(1)
    );
    expect(hasUnsavedWork('iid-table-back')).toBe(true);
  });

  // Two dirty elements used to mean two consecutive dialogs, or one that
  // named only the first of them.
  it('asks once and names both when two elements are dirty', async () => {
    BrowserMod._spies.confirm.mockReturnValue(true);
    GridMod._spies.actions = [{ type: 'next' }];
    setDocxEditorDirty('iid-both', 'document-container-a', true);
    setUnsavedWork('iid-both', 'table:t1', 'Table has unsaved changes.');

    render(<JSForm formId='f1' _internalId='iid-both' />);
    await clickTrigger();

    await waitFor(() =>
      expect(BrowserMod._spies.confirm).toHaveBeenCalledTimes(1)
    );
    expect(BrowserMod._spies.confirm).toHaveBeenCalledWith(
      `${UNSAVED_DOCX_MESSAGE}\n\nTable has unsaved changes.`
    );
  });

  it('leaves another form on the page alone', async () => {
    BrowserMod._spies.confirm.mockReturnValue(true);
    GridMod._spies.actions = [{ type: 'next' }];
    setUnsavedWork('iid-other-form', 'table:t1', 'Table has unsaved changes.');

    render(<JSForm formId='f1' _internalId='iid-clean-form' />);
    await clickTrigger();

    await act(async () => {});
    expect(BrowserMod._spies.confirm).not.toHaveBeenCalled();
    expect(hasDirtyDocxEditors('iid-clean-form')).toBe(false);
  });
});

describe('ReactForm sharedCodes initialization', () => {
  it('sets sharedCodes to empty array when shared_codes is null', async () => {
    // Arrange: override FeatheryClient mock to return null shared_codes
    const MockClient = FeatheryClient;
    MockClient.prototype.fetchForm = async () => ({
      steps: [
        {
          key: 'step-1',
          id: 's1',
          servar_fields: [],
          buttons: [],
          next_conditions: []
        }
      ],
      form_name: 'Test Form',
      completion_behavior: '',
      formOff: false,
      logic_rules: [],
      shared_codes: null, // explicitly null
      track_hashes: false
    });

    render(<JSForm formId='f1' _internalId='iid-sc1' />);
    const btn = await screen.findByTestId('btn'); // wait for Grid render

    // Assert: sharedCodes should be initialized to empty array safely
    expect(btn).toBeInTheDocument();

    // Accessing internalState mock to confirm
    const sharedCodes: any = internalState.sharedCodes;
    expect(Array.isArray(internalState.sharedCodes)).toBe(true);
    expect(sharedCodes?.length).toBe(0);
  });

  it('sets sharedCodes to empty array when shared_codes is undefined', async () => {
    // Arrange: override FeatheryClient mock to return undefined shared_codes
    const MockClient = FeatheryClient;
    MockClient.prototype.fetchForm = async () => ({
      steps: [
        {
          key: 'step-1',
          id: 's1',
          servar_fields: [],
          buttons: [],
          next_conditions: []
        }
      ],
      form_name: 'Test Form',
      completion_behavior: '',
      formOff: false,
      logic_rules: [],
      // shared_codes is intentionally omitted to be undefined
      track_hashes: false
    });

    render(<JSForm formId='f1' _internalId='iid-sc2' />);
    const btn = await screen.findByTestId('btn');

    // Assert
    const sharedCodes: any = internalState.sharedCodes;
    expect(btn).toBeInTheDocument();
    expect(Array.isArray(sharedCodes)).toBe(true);
    expect(sharedCodes?.length).toBe(0);
  });
});

describe('useCheckButtonAction behavior', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Reset mocked hook internal state
    CheckButtonActionMod._spies.buttonActionStateRef.current = null;
    CheckButtonActionMod._spies.setButtonLoaderRef.current = jest.fn();
    CheckButtonActionMod._spies.clearLoadersRef.current = jest.fn();
  });

  it('calls setButtonLoader when _setButtonLoading(true) with a tracked button', async () => {
    // Arrange: inject a custom setButtonLoader
    const setButtonLoader = jest.fn(async () => {});
    const api = CheckButtonActionMod.useCheckButtonAction(setButtonLoader);

    // No tracked button yet - should not call loader
    await api._setButtonLoading(true);
    expect(setButtonLoader).not.toHaveBeenCalled();

    // Create tracked state via updateButtonActionState
    const el = {
      id: 'b-load',
      properties: {
        actions: []
      }
    };
    api.updateButtonActionState('button', el);

    // Act
    await api._setButtonLoading(true);

    // Assert
    expect(setButtonLoader).toHaveBeenCalledTimes(1);
    expect(setButtonLoader).toHaveBeenCalledWith(el);
  });

  it('calls clearLoaders when _setButtonLoading(false) and there is no running state', async () => {
    const setButtonLoader = jest.fn();
    const clearLoaders = jest.fn();
    const api = CheckButtonActionMod.useCheckButtonAction(
      setButtonLoader,
      clearLoaders
    );

    // Create tracked button state, then end element action
    const el = {
      id: 'b-clear',
      properties: {
        actions: []
      }
    };
    api.updateButtonActionState('button', el);
    api.clearButtonActionState();

    // Ensure not running
    expect(api.isButtonActionRunning()).toBe(false);

    // Act
    await api._setButtonLoading(false);

    // Assert
    expect(clearLoaders).toHaveBeenCalledTimes(1);
  });

  it('JSForm flow: tracks button state even when block_button_clicks is not set', async () => {
    render(<JSForm formId='f1' _internalId='iid-btn-1' />);

    const btn = await screen.findByTestId('btn');
    fireEvent.click(btn);

    await waitFor(() =>
      expect(
        CheckButtonActionMod._spies.updateButtonActionState
      ).toHaveBeenCalledWith(
        'button',
        expect.objectContaining({ id: 'b1' }),
        undefined
      )
    );
  });

  it('sets running when a button action starts and triggers setButtonLoader while user logic running', async () => {
    // Initialize mocked hook with an injectable setButtonLoader
    const setButtonLoader = jest.fn(async () => {});
    const api = CheckButtonActionMod.useCheckButtonAction(setButtonLoader);

    const element = {
      id: 'b-button',
      properties: {
        actions: []
      }
    };

    // button clicks should set the internal state
    api.updateButtonActionState('button', element);

    expect(CheckButtonActionMod._spies.buttonActionStateRef.current).toEqual({
      button: element,
      isElementActionRunning: true
    });

    // Starting user logic
    await api.setUserLogicRunning(true);

    // Still running due to element action
    expect(api.isButtonActionRunning()).toBe(true);

    // Stopping user logic keeps running because element action is still true
    await api.setUserLogicRunning(false);
    expect(api.isButtonActionRunning()).toBe(true);

    // Stopping element action ends running state
    api.clearButtonActionState();
    expect(api.isButtonActionRunning()).toBe(false);
  });

  it('does not call setButtonLoader when user logic running is set to false', async () => {
    const setButtonLoader = jest.fn(async () => {});
    const api = CheckButtonActionMod.useCheckButtonAction(setButtonLoader);

    // No state yet: setting false should not call loader
    await api.setUserLogicRunning(false);
    expect(setButtonLoader).not.toHaveBeenCalled();

    // Create state then set false again: still should not call loader
    const el = {
      id: 'b-x',
      properties: {
        actions: []
      }
    };
    api.updateButtonActionState('button', el);
    await api.setUserLogicRunning(false);
    expect(setButtonLoader).not.toHaveBeenCalled();
  });

  it('ignores non-button element types in updateButtonActionState', () => {
    const api = CheckButtonActionMod.useCheckButtonAction(jest.fn());

    // container element should not be tracked
    api.updateButtonActionState('container', {
      id: 'c1',
      properties: {}
    });

    expect(CheckButtonActionMod._spies.buttonActionStateRef.current).toBeNull();
    expect(api.isButtonActionRunning()).toBe(false);
  });
});

describe('enableFormTools', () => {
  const registerTool = jest.fn(() => Promise.resolve());

  afterEach(() => {
    registerTool.mockClear();
    delete (document as any).modelContext;
  });

  it('registers the form tools when enableFormTools is on and a WebMCP runtime exists', async () => {
    (document as any).modelContext = { registerTool };

    render(<JSForm formId='f1' _internalId='iid-tools-on' enableFormTools />);
    await screen.findByTestId('btn');

    // Registration runs in FormWebMCPTools' effect, which can fire after the
    // button appears, so wait for it rather than asserting on the first tick.
    await waitFor(() =>
      expect(registerTool.mock.calls.map(([tool]: any) => tool.name)).toEqual([
        'feathery_get_step',
        'feathery_fill_step',
        'feathery_next_step'
      ])
    );
  });

  it('does not register tools when enableFormTools is left off', async () => {
    (document as any).modelContext = { registerTool };

    render(<JSForm formId='f1' _internalId='iid-tools-off' />);
    await screen.findByTestId('btn');

    expect(registerTool).not.toHaveBeenCalled();
  });

  it('does not register tools without a document.modelContext runtime', async () => {
    render(
      <JSForm formId='f1' _internalId='iid-tools-no-runtime' enableFormTools />
    );
    await screen.findByTestId('btn');

    expect(registerTool).not.toHaveBeenCalled();
  });

  it("runs a tool-driven button press through the form's own click handling", async () => {
    (internalState as any)['iid-tools-click'] = {};

    render(
      <JSForm formId='f1' _internalId='iid-tools-click' enableFormTools />
    );
    await screen.findByTestId('btn');

    const callbacks = (internalState as any)['iid-tools-click']
      .formToolsCallbacks;
    expect(typeof callbacks?.buttonOnClick).toBe('function');

    await act(async () => {
      await callbacks.buttonOnClick({ id: 'b1', properties: { actions: [] } });
    });

    // The same side effect a real click on this button produces
    expect(
      CheckButtonActionMod._spies.updateButtonActionState
    ).toHaveBeenCalledWith(
      'button',
      expect.objectContaining({ id: 'b1' }),
      undefined
    );

    delete (internalState as any)['iid-tools-click'];
  });
});

describe('URL action completion', () => {
  const refusal = 'Some answers are still being saved. Please try again.';

  afterEach(() => {
    ClientMod._spies.registerEvent.mockResolvedValue(undefined);
  });

  it('stays on the form and shows the refusal when completion is refused', async () => {
    ClientMod._spies.registerEvent.mockImplementation(async (event: any) => {
      if (event.completed) throw new Error(refusal);
    });
    GridMod._spies.actions = [{ type: 'url', url: 'https://example.org/done' }];

    render(<JSForm formId='f1' _internalId='iid-url-refused' />);
    fireEvent.click(await screen.findByTestId('btn'));

    await waitFor(() =>
      expect(FormHelperMod.setFormElementError).toHaveBeenCalledWith(
        expect.objectContaining({ message: `Error: ${refusal}` })
      )
    );
    expect(BrowserMod._spies.location.href).toBe('https://example.com/');
  });
});

describe('navigation to a missing step', () => {
  // A target can point at a step that was deleted or renamed after it was
  // configured (e.g. a stepper entry). The form should stay put and leave
  // the element clickable rather than throwing with its click lock held.
  it('stays on the current step and releases the click lock', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const missingStepWarnings = () =>
      warn.mock.calls.filter((call) =>
        String(call[0]).includes('"deleted-step" does not exist')
      ).length;
    GridMod._spies.actions = [{ type: 'next', next_step_key: 'deleted-step' }];

    render(<JSForm formId='f1' _internalId='iid-missing-step' />);
    const trigger = await screen.findByTestId('btn');

    fireEvent.click(trigger);
    await waitFor(() => expect(missingStepWarnings()).toBe(1));
    fireEvent.click(trigger);
    await waitFor(() => expect(missingStepWarnings()).toBe(2));
    expect(screen.getByTestId('btn')).toBeInTheDocument();

    warn.mockRestore();
  });
});
