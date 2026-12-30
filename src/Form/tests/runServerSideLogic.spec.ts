import { runServerSideLogic } from '../logic';
import {
  getFieldsSetOnlyByLogic,
  markFieldsSetOutsideLogic,
  resetFieldValueSources
} from '../../utils/fieldValueSources';
import { updateSessionValues } from '../../utils/formHelperFunctions';
import { fieldValues, init, initState } from '../../utils/init';

const SERVER_RULE = {
  id: 'server-rule-1',
  name: 'Compute score',
  trigger_event: 'form_load',
  server_side: true,
  elements: []
} as any;

const clearFieldValues = () => {
  Object.keys(fieldValues).forEach((key) => delete fieldValues[key]);
};

describe('runServerSideLogic', () => {
  beforeEach(() => {
    init('sdkKey', { userId: 'submission-1' });
    resetFieldValueSources();
    clearFieldValues();
    initState.renderCallbacks = {};
    initState.formSchemas = {
      intake: {
        steps: {
          main: {
            servar_fields: [
              {
                servar: {
                  key: 'trustee',
                  type: 'button_group',
                  repeated: false
                }
              },
              { servar: { key: 'items', type: 'text_field', repeated: true } }
            ]
          }
        }
      }
    };
  });

  afterEach(() => {
    resetFieldValueSources();
    clearFieldValues();
    initState.formSchemas = {};
    initState.renderCallbacks = {};
  });

  it('marks only changed_fields from the server response and leaves untouched hydrated fields unmarked', async () => {
    updateSessionValues({
      servars: ['status', 'trustee', 'items'],
      file_values: {},
      field_values: {
        status: 'Approved',
        trustee: 'No',
        items: [null, 'foo']
      }
    });
    // Simulate a checkbox step default initialized before the rule writes false
    fieldValues.agree = false;

    const observedDuringRender: string[][] = [];
    initState.renderCallbacks = {
      form1: {
        form: () => {
          observedDuringRender.push(
            getFieldsSetOnlyByLogic([
              'status',
              'trustee',
              'items',
              'agree',
              'score'
            ])
          );
        }
      }
    };

    const client = {
      runServerSideLogicRule: jest.fn().mockResolvedValue({
        field_data: {
          status: 'Approved',
          trustee: ['No'],
          items: [null, 'foo'],
          agree: false,
          score: 42
        },
        changed_fields: ['agree', 'score'],
        file_values: {}
      })
    };

    await runServerSideLogic(SERVER_RULE, client, false);

    expect(fieldValues.status).toBe('Approved');
    expect(fieldValues.trustee).toEqual(['No']);
    expect(fieldValues.agree).toBe(false);
    expect(fieldValues.score).toBe(42);
    expect(
      getFieldsSetOnlyByLogic(['status', 'trustee', 'items', 'agree', 'score'])
    ).toEqual(['agree', 'score']);
    expect(observedDuringRender[0]).toEqual(['agree', 'score']);
  });

  it('marks nothing when the server reports an empty changed_fields list', async () => {
    fieldValues.status = 'Approved';
    const client = {
      runServerSideLogicRule: jest.fn().mockResolvedValue({
        field_data: {
          status: 'Approved',
          synced_elsewhere: 'from_db'
        },
        changed_fields: [],
        file_values: {}
      })
    };

    await runServerSideLogic(SERVER_RULE, client, false);

    expect(fieldValues.synced_elsewhere).toBe('from_db');
    expect(getFieldsSetOnlyByLogic(['status', 'synced_elsewhere'])).toEqual([]);
  });

  it('keeps filler-edited fields outside logic_set_fields even when the rule updates them', async () => {
    markFieldsSetOutsideLogic(['status']);
    const client = {
      runServerSideLogicRule: jest.fn().mockResolvedValue({
        field_data: { status: 'Auto', score: 42 },
        changed_fields: ['status', 'score'],
        file_values: {}
      })
    };

    await runServerSideLogic(SERVER_RULE, client, false);

    expect(getFieldsSetOnlyByLogic(['status', 'score'])).toEqual(['score']);
  });

  it('sends unsaved answers and keeps answers typed while the rule ran', async () => {
    Object.assign(fieldValues, { client: 'B', note: 'draft', total: 1 });
    const client = {
      runServerSideLogicRule: jest.fn().mockImplementation(async () => {
        fieldValues.client = 'C';
        fieldValues.phone = '555';
        return {
          field_data: { client: 'B', note: 'draft', phone: '111', total: 7 },
          changed_fields: ['total'],
          file_values: {}
        };
      })
    };

    await runServerSideLogic(SERVER_RULE, client, false, {
      client: 'B',
      note: 'draft'
    });

    expect(client.runServerSideLogicRule).toHaveBeenCalledWith(SERVER_RULE.id, {
      client: 'B',
      note: 'draft'
    });
    expect(fieldValues).toMatchObject({
      client: 'C',
      phone: '555',
      total: 7
    });
  });

  it('does not put a saved answer back over the one the rule was sent', async () => {
    // A server that predates field_values echoes the saved answer
    fieldValues.client = 'B';
    const client = {
      runServerSideLogicRule: jest.fn().mockResolvedValue({
        field_data: { client: 'A' },
        changed_fields: [],
        file_values: {}
      })
    };

    await runServerSideLogic(SERVER_RULE, client, false, { client: 'B' });

    expect(fieldValues.client).toBe('B');
  });

  it('falls back to diffing fieldValues when an older backend omits changed_fields', async () => {
    updateSessionValues({
      servars: ['status', 'trustee', 'notes', 'meta'],
      file_values: {},
      field_values: {
        status: 'Approved',
        trustee: 'No',
        notes: 'old',
        meta: { tier: 'gold' }
      }
    });

    const client = {
      runServerSideLogicRule: jest.fn().mockResolvedValue({
        field_data: {
          status: 'Approved',
          trustee: 'No',
          meta: { tier: 'gold' },
          notes: '',
          score: 42
        },
        file_values: {}
      })
    };

    const reportedChanges = await runServerSideLogic(
      SERVER_RULE,
      client,
      false
    );

    expect(reportedChanges).toEqual([]);
    expect(fieldValues.trustee).toEqual(['No']);
    expect(fieldValues.notes).toBe('');
    expect(fieldValues.score).toBe(42);
    expect(
      getFieldsSetOnlyByLogic(['status', 'trustee', 'meta', 'notes', 'score'])
    ).toEqual(['notes', 'score']);
  });
});
