import {
  ClientMod,
  FieldHelperMod,
  GridMod,
  HideAndRepeatsMod,
  ValidationMod
} from './testMocks';
import { act, cleanup, render, screen } from '@testing-library/react';
import { JSForm } from '..';
import { fieldValues } from '../../utils/init';
import internalState from '../../utils/internalState';

const textField = {
  id: 'el-name',
  properties: {},
  servar: { id: 's-name', key: 'name', type: 'text_field', repeat_trigger: '' }
};
const cityField = {
  id: 'el-city',
  properties: {},
  servar: { id: 's-city', key: 'city', type: 'text_field', repeat_trigger: '' }
};
const fileField = {
  id: 'el-resume',
  properties: {},
  servar: {
    id: 's-resume',
    key: 'resume',
    type: 'file_upload',
    repeat_trigger: ''
  }
};

// Renders a one-step form holding the test fields, with the autosave setting
// on or off, and hands back the form context the grid receives
const renderForm = async (autosave: boolean, id: string) => {
  ClientMod._spies.state.autosave = autosave;
  ClientMod._spies.state.steps = [
    {
      key: 'step-1',
      id: 's1',
      servar_fields: [textField, cityField, fileField],
      buttons: [],
      subgrids: [],
      next_conditions: []
    }
  ];
  render(<JSForm formId='f1' _internalId={`iid-autosave-${id}`} />);
  await screen.findByTestId('btn');
  // Lets the step's mount effects run, so they can't reset a test's first save
  await act(async () => {});
  return GridMod._spies.form;
};

// Changes a field the way a rendered input does: the value, then its handler
const changeField = (
  form: any,
  value: any,
  field: any,
  options: Record<string, any> = {}
) =>
  act(() => {
    GridMod._spies.form.changeValue(value, field);
    GridMod._spies.form.fieldOnChange({
      fieldID: field.id,
      fieldKey: field.servar.key,
      servarId: field.servar.id
    })(options);
  });

describe('autosave on field change', () => {
  beforeEach(() => {
    // The validity check is mocked, so the form only needs positions to exist
    HideAndRepeatsMod._spies.visiblePositions = { k: [true] };
    ValidationMod._spies.fieldValid = true;
    delete fieldValues.name;
    delete fieldValues.city;
    delete fieldValues.resume;
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    cleanup();
    ClientMod._spies.state.autosave = false;
    ClientMod._spies.state.steps = null;
    ClientMod._spies.state.logicRules = [];
    ClientMod._spies.unsavedCustomFields.mockReturnValue({});
    FieldHelperMod.unsavedStepAnswers.mockReset().mockReturnValue({});
    delete internalState['iid-autosave-server-rule'];
    HideAndRepeatsMod._spies.visiblePositions = {};
    FieldHelperMod.FILE_FIELD_TYPES.length = 0;
  });

  it('saves a valid field through the debounced custom submit', async () => {
    const form = await renderForm(true, 'valid');

    changeField(form, 'Ada', textField);

    expect(ValidationMod.isFieldValid).toHaveBeenCalledWith(
      expect.objectContaining({ fieldKey: 'name' })
    );
    expect(ClientMod._spies.submitCustom).toHaveBeenCalledWith({ name: 'Ada' });
  });

  it('withdraws an unsent save once the field turns invalid', async () => {
    const form = await renderForm(true, 'invalid');
    changeField(form, 'Ada', textField);
    ClientMod._spies.submitCustom.mockClear();

    ValidationMod._spies.fieldValid = false;
    changeField(form, 'A', textField);

    expect(ClientMod._spies.submitCustom).not.toHaveBeenCalled();
    expect(ClientMod._spies.discardPendingCustomField).toHaveBeenCalledWith(
      'name',
      'Ada'
    );
    expect(ValidationMod.validateElements).not.toHaveBeenCalled();
  });

  it('does nothing when the form setting is off', async () => {
    const form = await renderForm(false, 'off');

    changeField(form, 'Ada', textField);

    expect(ValidationMod.isFieldValid).not.toHaveBeenCalled();
    expect(ClientMod._spies.submitCustom).not.toHaveBeenCalled();
  });

  it('hands a server rule the answers on screen, over older queued ones', async () => {
    ClientMod._spies.state.logicRules = [
      {
        id: 'rule-1',
        trigger_event: 'change',
        server_side: true,
        elements: ['s-name']
      }
    ];
    ClientMod._spies.unsavedCustomFields.mockReturnValue({
      set_by_rule: 'queued',
      name: 'older'
    });
    FieldHelperMod.unsavedStepAnswers.mockImplementation(() => ({
      name: fieldValues.name
    }));
    internalState['iid-autosave-server-rule'] = {
      currentStep: { id: 's1' }
    } as any;
    const form = await renderForm(false, 'server-rule');

    changeField(form, 'Ada', textField);
    await act(async () => {});

    expect(ClientMod._spies.runServerSideLogicRule).toHaveBeenCalledWith(
      'rule-1',
      { set_by_rule: 'queued', name: 'Ada' }
    );
  });

  describe('when a server rule changes the answer just typed', () => {
    const runRule = async (autosave: boolean, id: string) => {
      ClientMod._spies.state.logicRules = [
        {
          id: 'rule-1',
          trigger_event: 'change',
          server_side: true,
          elements: ['s-name']
        }
      ];
      ClientMod._spies.runServerSideLogicRule.mockResolvedValueOnce({
        field_data: { name: 'ADA', city: 'Paris' },
        changed_fields: ['name', 'city']
      });
      internalState[`iid-autosave-${id}`] = {
        currentStep: { id: 's1' }
      } as any;
      const form = await renderForm(autosave, id);
      changeField(form, 'Ada', textField);
      await act(async () => {});
      delete internalState[`iid-autosave-${id}`];
      return form;
    };

    it('saves the changed answer over the older one being saved', async () => {
      // The older save finishes while the rule runs
      ClientMod._spies.unsavedCustomFields
        .mockReturnValueOnce({ name: 'Ada' })
        .mockReturnValue({});

      await runRule(true, 'rule-over-save');

      expect(ClientMod._spies.submitCustom.mock.calls).toEqual([
        [{ name: 'Ada' }],
        [{ name: 'ADA' }]
      ]);
    });

    it("withdraws the rule's value once the step submit carries it", async () => {
      ClientMod._spies.unsavedCustomFields.mockReturnValue({ name: 'Ada' });
      FieldHelperMod._spies.formattedFields = {
        name: { value: 'ADA', type: 'text_field', displayName: '' }
      };
      const form = await runRule(true, 'rule-then-submit');

      await submit(form);

      expect(ClientMod._spies.discardPendingCustomField).toHaveBeenCalledWith(
        'name',
        'ADA'
      );
    });

    it('saves nothing when no older answer is being saved', async () => {
      await runRule(false, 'rule-no-save');

      expect(fieldValues.name).toBe('ADA');
      expect(ClientMod._spies.submitCustom).not.toHaveBeenCalled();
    });
  });

  it('skips a value written without the change handler, like a rollback', async () => {
    const form = await renderForm(true, 'rollback');

    act(() => {
      form.changeValue('Ada', textField);
    });

    expect(ClientMod._spies.submitCustom).not.toHaveBeenCalled();
  });

  it('also saves the fields an address selection filled in', async () => {
    const form = await renderForm(true, 'address');
    act(() => {
      form.changeValue('Paris', cityField);
    });

    changeField(form, '1 Rue', textField, { relatedServarIds: ['s-city'] });

    expect(ClientMod._spies.submitCustom).toHaveBeenCalledWith({
      name: '1 Rue'
    });
    expect(ClientMod._spies.submitCustom).toHaveBeenCalledWith({
      city: 'Paris'
    });
  });

  it('resets a saved field on the server once it hides', async () => {
    const form = await renderForm(true, 'hide');
    changeField(form, 'Ada', textField);
    ClientMod._spies.submitCustom.mockClear();

    HideAndRepeatsMod._spies.visiblePositions = { k: [false] };
    act(() => {
      form.changeValue('Paris', cityField);
    });

    expect(ClientMod._spies.submitCustom).toHaveBeenCalledWith({ name: '' });
  });

  // The handler an input fires from its debounce, without the edit itself
  const lateChangeHandler = (form: any, field: any) =>
    act(() => {
      form.fieldOnChange({
        fieldID: field.id,
        fieldKey: field.servar.key,
        servarId: field.servar.id
      })();
    });

  const submit = (form: any) =>
    act(async () => {
      await form.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

  it('leaves a submitted step to its submit, and resumes if the submit fails', async () => {
    const form = await renderForm(true, 'submitted');
    let failSubmit!: (error: Error) => void;
    ClientMod._spies.submitStep.mockReturnValueOnce(
      new Promise((_resolve, reject) => (failSubmit = reject))
    );
    act(() => {
      form.changeValue('Ada', textField);
    });
    await submit(form);
    expect(ClientMod._spies.submitStep).toHaveBeenCalledTimes(1);

    lateChangeHandler(form, textField);
    expect(ClientMod._spies.submitCustom).not.toHaveBeenCalled();

    await act(async () => {
      failSubmit(new Error('offline'));
    });
    lateChangeHandler(form, textField);
    expect(ClientMod._spies.submitCustom).toHaveBeenCalledWith({ name: 'Ada' });
  });

  it('withdraws a queued save of a field the step submit carries', async () => {
    const form = await renderForm(true, 'withdrawn');
    FieldHelperMod._spies.formattedFields = {
      name: { value: 'Ada', type: 'text_field' }
    };
    changeField(form, 'Ada', textField);
    changeField(form, 'Paris', cityField);

    try {
      await submit(form);
    } finally {
      FieldHelperMod._spies.formattedFields = {};
    }

    const { discardPendingCustomField } = ClientMod._spies;
    expect(discardPendingCustomField).toHaveBeenCalledTimes(1);
    expect(discardPendingCustomField).toHaveBeenCalledWith('name', 'Ada');
  });

  it('autosaves a new edit after a submit that kept the user on the step', async () => {
    const form = await renderForm(true, 'stayed');
    act(() => {
      form.changeValue('Ada', textField);
    });
    await submit(form);
    lateChangeHandler(form, textField);
    expect(ClientMod._spies.submitCustom).not.toHaveBeenCalled();

    changeField(form, 'Ada L', textField);

    expect(ClientMod._spies.submitCustom).toHaveBeenCalledWith({
      name: 'Ada L'
    });
  });

  it('forgets the upload of a file field that hides, so the step submit sends it again', async () => {
    FieldHelperMod.FILE_FIELD_TYPES.push('file_upload');
    const form = await renderForm(true, 'hide-file');
    // Saving marks the field before its delayed upload, which the hide cancels
    changeField(form, [Promise.resolve(new File([], 'a.pdf'))], fileField);

    HideAndRepeatsMod._spies.visiblePositions = { k: [false] };
    act(() => {
      form.changeValue('Paris', cityField);
    });

    expect(ClientMod._spies.submitCustom).toHaveBeenCalledWith({ resume: '' });
    expect(ClientMod._spies.forgetUploadedFile).toHaveBeenCalledWith('resume');
  });

  it('uploads a file once its changes settle, outside the step queue', async () => {
    FieldHelperMod.FILE_FIELD_TYPES.push('file_upload');
    const form = await renderForm(true, 'file');
    jest.useFakeTimers();
    const first = Promise.resolve(new File([], 'a.pdf'));
    const second = Promise.resolve(new File([], 'b.pdf'));

    changeField(form, [first], fileField);
    changeField(form, [first, second], fileField);
    expect(ClientMod._spies.autosaveFiles).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1000);
    });

    expect(ClientMod._spies.submitCustom).not.toHaveBeenCalled();
    expect(ClientMod._spies.submitFiles).not.toHaveBeenCalled();
    expect(ClientMod._spies.autosaveFiles).toHaveBeenCalledTimes(1);
    expect(ClientMod._spies.autosaveFiles).toHaveBeenCalledWith([
      {
        servar: expect.objectContaining({
          key: 'resume',
          file_upload: [first, second]
        }),
        stepKey: 'step-1'
      }
    ]);
  });
});
