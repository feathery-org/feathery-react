import { screenSanctions } from '@feathery/client-utils';
import FeatheryClient from '../featheryClient';
import { initInfo } from '../init';

// client-utils builds the request and its errors and tests them; here only the forwarding is checked
jest.mock('@feathery/client-utils', () => ({
  ...jest.requireActual('@feathery/client-utils'),
  screenSanctions: jest.fn()
}));

jest.mock('../init', () => ({
  initInfo: jest.fn(() => ({ sdkKey: 'sdkKey', userId: 'user-1' })),
  initFormsPromise: Promise.resolve(),
  initState: { formSessions: {} },
  fieldValues: {},
  filePathMap: {},
  fileDeduplicationCount: {},
  fileRetryStatus: {}
}));

describe('FeatheryClient.screenSanctions', () => {
  it('screens the name for the form and user and returns the screening', async () => {
    const screening = { screening_id: 'screening-1', result: 'clear' };
    (screenSanctions as jest.Mock).mockResolvedValue(screening);
    const params = {
      name: 'Jane Smith',
      entityType: 'individual' as const,
      threshold: 95
    };

    await expect(
      new FeatheryClient('formKey').screenSanctions(params)
    ).resolves.toBe(screening);
    expect(screenSanctions).toHaveBeenCalledWith(
      'sdkKey',
      params,
      'formKey',
      'user-1'
    );
  });

  it('rejects with the client-utils error, so a rule never takes a failed check for a clear one', async () => {
    (screenSanctions as jest.Mock).mockRejectedValue(
      new Error('Sanctions screening failed: too many screenings')
    );

    await expect(
      new FeatheryClient('formKey').screenSanctions({ name: 'Jane Smith' })
    ).rejects.toThrow('Sanctions screening failed');
  });

  it("refuses without calling the API when the form doesn't save data, since the record keeps the name", async () => {
    // The embed's noSave counts even when the form's own setting saves
    const embedNoSave = new FeatheryClient('formKey');
    embedNoSave._noSave = false;
    (initInfo as jest.Mock).mockReturnValueOnce({
      sdkKey: 'sdkKey',
      userId: 'user-1',
      initNoSave: true
    });
    const formNoSave = new FeatheryClient('formKey');
    formNoSave._noSave = true;
    (screenSanctions as jest.Mock).mockClear();

    for (const client of [embedNoSave, formNoSave]) {
      await expect(
        client.screenSanctions({ name: 'Jane Smith' })
      ).rejects.toThrow('needs a form that saves data');
    }
    expect(screenSanctions).not.toHaveBeenCalled();
  });
});
