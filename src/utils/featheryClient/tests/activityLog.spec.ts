// Enters through index.ts and mocks '../../init' for the reasons given in
// fetchSession.spec.ts.
import FeatheryClient from '../index';
import { initInfo } from '../../init';
import { apiFetch } from '@feathery/client-utils';

jest.mock('@feathery/client-utils', () => ({
  ...jest.requireActual('@feathery/client-utils'),
  apiFetch: jest.fn()
}));

jest.mock('../../init', () => ({
  initInfo: jest.fn(),
  initFormsPromise: Promise.resolve(),
  initState: { formSessions: {}, remountCallbacks: {} },
  fieldValues: {},
  filePathMap: {},
  fileDeduplicationCount: {},
  fileRetryStatus: {}
}));

const session = (activityLog: boolean) =>
  (initInfo as jest.Mock).mockReturnValue({
    sdkKey: 'sdkKey',
    userId: 'userId',
    formSessions: { 'form-key': { activity_log: activityLog } }
  });

const ruleRun = { type: 'rule.run', status: 'ok', payload: { rule_id: 'r1' } };
const sentBodies = () =>
  (apiFetch as jest.Mock).mock.calls.map(([, , options]) =>
    JSON.parse(options.body)
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  (apiFetch as jest.Mock).mockResolvedValue(undefined);
});

afterEach(() => jest.useRealTimers());

describe('recordActivity', () => {
  it('sends nothing when the org has no activity log or the form is a draft', () => {
    session(false);
    new FeatheryClient('form-key').recordActivity(ruleRun as any);
    session(true);
    new FeatheryClient('form-key', [], true).recordActivity(ruleRun as any);

    jest.runAllTimers();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('batches events and sends them after a short delay', () => {
    session(true);
    const client = new FeatheryClient('form-key');
    client.recordActivity(ruleRun as any);
    client.recordActivity({ type: 'action.run', step_key: 'Step 1' });
    expect(apiFetch).not.toHaveBeenCalled();

    jest.runAllTimers();
    const [body] = sentBodies();
    expect(body).toMatchObject({ form_key: 'form-key', fuser_key: 'userId' });
    expect(body.events).toHaveLength(2);
    expect(body.events[0]).toMatchObject(ruleRun);
    // Each event carries its own id and time, so a retry cannot duplicate it
    expect(body.events[0].id).not.toEqual(body.events[1].id);
    expect(typeof body.events[1].timestamp).toBe('string');
  });

  it('sends a full batch at once and survives a failed request', async () => {
    session(true);
    (apiFetch as jest.Mock).mockRejectedValue(new TypeError('Failed to fetch'));
    const client = new FeatheryClient('form-key');
    for (let i = 0; i < 20; i++) client.recordActivity(ruleRun as any);

    expect(sentBodies()[0].events).toHaveLength(20);
    await expect(client.flushActivity()).resolves.toBeUndefined();
  });
});
