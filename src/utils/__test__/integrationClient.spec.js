import IntegrationClient from '../featheryClient/integrationClient';
import { fieldValues, initInfo } from '../init';
import {
  getApiUrl,
  getStaticUrl,
  setEnvironment
} from '@feathery/client-utils';

// Mock the API_URL and STATIC_URL to avoid circular dependency issues
// since ../featheryClient/integrationClient imports them from ../featheryClient
// and jest tries to load featheryClient and extend IntegrationClient before
// IntegrationClient is defined
jest.mock('../featheryClient', () => ({
  API_URL: '',
  STATIC_URL: ''
}));

setEnvironment('production');
const API_URL = getApiUrl();
const STATIC_URL = getStaticUrl();

jest.mock('../init', () => ({
  initInfo: jest.fn(),
  initFormsPromise: Promise.resolve(),
  initState: { formSessions: {} },
  fieldValues: {}
}));

describe('IntegrationClient', () => {
  // Read a request off the fetch mock. Assert bodies against the parsed object
  // rather than a serialized string, so key order and unrelated added fields
  // don't matter.
  const requestUrl = (call = 0) => global.fetch.mock.calls[call][0];
  const queryOf = (url) => new URLSearchParams(url.split('?')[1]);
  const requestMethod = (call = 0) => global.fetch.mock.calls[call][1].method;
  const requestBody = (call = 0) =>
    JSON.parse(global.fetch.mock.calls[call][1].body);

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn();
    initInfo.mockReturnValue({
      sdkKey: 'test_sdk_key',
      userId: 'test_user_id'
    });
  });

  afterEach(() => {
    if (global.fetch && global.fetch.mockClear) {
      global.fetch.mockClear();
    }
  });

  describe('customRolloutAction', () => {
    it('calls rollout endpoint with single automation ID', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const automationId = 'automation_1';
      const options = { waitForCompletion: true, multiple: false };

      Object.assign(fieldValues, { field1: 'value1', field2: 'value2' });

      global.fetch.mockResolvedValue({
        status: 200,
        json: jest.fn().mockResolvedValue({ result: 'success' })
      });

      // Act
      const result = await integrationClient.customRolloutAction(
        automationId,
        options
      );

      // Assert
      expect(requestUrl()).toBe(`${API_URL}rollout/custom-trigger/`);
      expect(requestMethod()).toBe('POST');
      // The one place the forwarded SDK key is pinned.
      expect(global.fetch.mock.calls[0][1].headers).toEqual(
        expect.objectContaining({ Authorization: 'Token test_sdk_key' })
      );
      expect(requestBody()).toEqual(
        expect.objectContaining({
          automation_ids: [automationId],
          sync: true,
          multiple: false,
          payload: fieldValues,
          form_key: formKey,
          fuser_key: 'test_user_id'
        })
      );
      expect(result).toEqual({ ok: true, payload: { result: 'success' } });
    });

    it('calls rollout endpoint with array of automation IDs', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const automationIds = ['automation_1', 'automation_2', 'automation_3'];
      const options = { waitForCompletion: false, multiple: true };

      Object.assign(fieldValues, { field1: 'value1' });

      global.fetch.mockResolvedValue({
        status: 200,
        json: jest.fn().mockResolvedValue({ results: ['result1', 'result2'] })
      });

      // Act
      const result = await integrationClient.customRolloutAction(
        automationIds,
        options
      );

      // Assert
      expect(requestUrl()).toBe(`${API_URL}rollout/custom-trigger/`);
      expect(requestBody()).toEqual(
        expect.objectContaining({
          automation_ids: automationIds,
          sync: false,
          multiple: true,
          payload: fieldValues,
          form_key: formKey,
          fuser_key: 'test_user_id'
        })
      );
      expect(result).toEqual({
        ok: true,
        payload: { results: ['result1', 'result2'] }
      });
    });

    it('handles error response from rollout endpoint', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const automationId = 'automation_1';
      const options = { waitForCompletion: true };

      global.fetch.mockResolvedValue({
        status: 400,
        text: jest.fn().mockResolvedValue('Automation failed')
      });

      // Act
      const result = await integrationClient.customRolloutAction(
        automationId,
        options
      );

      // Assert
      expect(result).toEqual({ ok: false, error: 'Automation failed' });
    });

    it('waits for submit queue before calling rollout endpoint', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const automationId = 'automation_1';
      const options = { waitForCompletion: true };

      let queueResolved = false;
      integrationClient.submitQueue = new Promise((resolve) => {
        setTimeout(() => {
          queueResolved = true;
          resolve();
        }, 50);
      });

      global.fetch.mockResolvedValue({
        status: 200,
        json: jest.fn().mockResolvedValue({})
      });

      // Act
      await integrationClient.customRolloutAction(automationId, options);

      // Assert
      expect(queueResolved).toBe(true);
      expect(global.fetch).toHaveBeenCalled();
    });
  });

  describe('sendEmail', () => {
    it('calls email endpoint with correct parameters', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const templateId = 'email_template_123';

      global.fetch.mockResolvedValue({
        status: 200
      });

      // Act
      await integrationClient.sendEmail(templateId);

      // Assert
      expect(requestUrl()).toBe(`${API_URL}email/logic-rule/`);
      expect(requestMethod()).toBe('POST');
      expect(requestBody()).toEqual(
        expect.objectContaining({
          template_id: templateId,
          form_key: formKey,
          fuser_key: 'test_user_id',
          skip_pfd: false
        })
      );
    });

    it('handles sendEmail when userId is undefined', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const templateId = 'email_template_123';

      initInfo.mockReturnValue({
        sdkKey: 'test_sdk_key',
        userId: 'user_id'
      });

      global.fetch.mockResolvedValue({
        status: 200
      });

      // Act
      await integrationClient.sendEmail(templateId);

      // Assert
      expect(requestUrl()).toBe(`${API_URL}email/logic-rule/`);
      expect(requestBody()).toEqual(
        expect.objectContaining({
          template_id: templateId,
          form_key: formKey,
          fuser_key: 'user_id',
          skip_pfd: false
        })
      );
    });
  });

  describe('getQuikForms', () => {
    it('calls quik dealer endpoint with correct parameters', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const dealerNames = ['dealer1', 'dealer2', 'dealer3'];

      global.fetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ forms: ['form1', 'form2'] })
      });

      // Act
      const result = await integrationClient.getQuikForms({ dealerNames });

      // Assert
      const dealerStr = encodeURIComponent(JSON.stringify(dealerNames));
      expect(global.fetch).toHaveBeenCalledWith(
        `${API_URL}quik/meta/dealer/?form_key=${formKey}&dealer=${dealerStr}`,
        {
          headers: {
            Authorization: 'Token test_sdk_key'
          },
          cache: 'no-store',
          keepalive: false
        }
      );
      expect(result).toEqual({ forms: ['form1', 'form2'] });
    });
  });

  describe('getQuikFormRoles', () => {
    it('calls quik form roles endpoint with correct parameters', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const formIds = [123, 456, 789];

      global.fetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ roles: ['signer', 'reviewer'] })
      });

      // Act
      const result = await integrationClient.getQuikFormRoles({ formIds });

      // Assert
      expect(global.fetch).toHaveBeenCalledWith(
        `${API_URL}quik/meta/form-roles/?form_key=${formKey}&quik_form_ids=${formIds.join(
          ','
        )}`,
        {
          headers: {
            Authorization: 'Token test_sdk_key'
          },
          cache: 'no-store',
          keepalive: false
        }
      );
      expect(result).toEqual({ roles: ['signer', 'reviewer'] });
    });
  });

  describe('getQuikAccountForms', () => {
    it('calls quik form account forms endpoint with correct parameters', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const custodian = 'custodian1';
      const accountType = 'account_type1';
      const isTransition = true;

      global.fetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ forms: ['form1', 'form2'] })
      });

      // Act
      const result = await integrationClient.getQuikAccountForms({
        custodian,
        accountType,
        isTransition
      });

      // Assert
      expect(global.fetch).toHaveBeenCalledWith(
        `${API_URL}quik/meta/account-forms/?form_key=${formKey}&custodian=${custodian}&account_type=${accountType}&is_transition=${isTransition}`,
        {
          headers: {
            Authorization: 'Token test_sdk_key'
          },
          cache: 'no-store',
          keepalive: false
        }
      );
      expect(result).toEqual({ forms: ['form1', 'form2'] });
    });
  });

  describe('generateQuikEnvelopes', () => {
    const createQuikClient = (formKey) => {
      const integrationClient = new IntegrationClient(formKey);
      integrationClient.QUIK_CHECK_INTERVAL = 1;
      integrationClient.QUIK_MAX_TIME = 10;
      return integrationClient;
    };

    beforeEach(() => {
      Object.keys(fieldValues).forEach((key) => delete fieldValues[key]);

      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue({ status: 'running' })
        })
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue({ status: 'complete' })
        });
    });

    it('uses configured attachments without a dynamic field', async () => {
      const formKey = 'test_form_key';
      const integrationClient = createQuikClient(formKey);
      const staticAttachments = [{ id: 'static-id', position: 'before' }];
      Object.assign(fieldValues, {
        quik_attachment_ids: [{ id: 'dynamic-id', position: 'after' }]
      });

      const resultPromise = integrationClient.generateQuikEnvelopes({
        form_fill_type: 'pdf',
        attachments: staticAttachments
      });

      expect(global.fetch).toHaveBeenCalledWith(
        `${STATIC_URL}quik/document/`,
        expect.objectContaining({
          body: expect.any(String)
        })
      );
      expect(requestBody()).toEqual(
        expect.objectContaining({
          attachments: staticAttachments
        })
      );

      await resultPromise;
    });

    it('ignores action-level dynamic attachment fields without a configured row', async () => {
      const formKey = 'test_form_key';
      const integrationClient = createQuikClient(formKey);
      Object.assign(fieldValues, {
        quik_attachment_ids: ['document-id', 'envelope-id']
      });

      const resultPromise = integrationClient.generateQuikEnvelopes({
        form_fill_type: 'pdf',
        quik_attachments_field_key: 'quik_attachment_ids',
        quik_attachments_position: 'after',
        attachments: [{ id: 'static-id', position: 'before' }]
      });

      expect(requestBody()).toEqual(
        expect.objectContaining({
          attachments: [{ id: 'static-id', position: 'before' }]
        })
      );

      await resultPromise;
    });

    it('expands dynamic attachment placeholders in configured order', async () => {
      const formKey = 'test_form_key';
      const integrationClient = createQuikClient(formKey);
      Object.assign(fieldValues, {
        quik_attachment_ids: ['document-id', 'envelope-id']
      });

      const resultPromise = integrationClient.generateQuikEnvelopes({
        form_fill_type: 'pdf',
        attachments: [
          { id: 'before-static-id', position: 'before' },
          {
            id: '__quik_dynamic_attachments__',
            position: 'before',
            field_key: 'quik_attachment_ids'
          },
          { id: 'after-dynamic-static-id', position: 'before' }
        ]
      });

      expect(requestBody()).toEqual(
        expect.objectContaining({
          attachments: [
            { id: 'before-static-id', position: 'before' },
            { id: 'document-id', position: 'before' },
            { id: 'envelope-id', position: 'before' },
            { id: 'after-dynamic-static-id', position: 'before' }
          ]
        })
      );

      await resultPromise;
    });

    it('expands multiple dynamic attachment fields in configured order', async () => {
      const formKey = 'test_form_key';
      const integrationClient = createQuikClient(formKey);
      Object.assign(fieldValues, {
        first_quik_attachment_ids: ['first-document-id', 'first-envelope-id'],
        second_quik_attachment_ids: ['second-document-id']
      });

      const resultPromise = integrationClient.generateQuikEnvelopes({
        form_fill_type: 'pdf',
        attachments: [
          { id: 'before-static-id', position: 'before' },
          {
            id: '__quik_dynamic_attachments__:first-field-id',
            position: 'before',
            field_key: 'first_quik_attachment_ids'
          },
          { id: 'middle-static-id', position: 'before' },
          {
            id: '__quik_dynamic_attachments__:second-field-id',
            position: 'before',
            field_key: 'second_quik_attachment_ids'
          }
        ]
      });

      expect(requestBody()).toEqual(
        expect.objectContaining({
          attachments: [
            { id: 'before-static-id', position: 'before' },
            { id: 'first-document-id', position: 'before' },
            { id: 'first-envelope-id', position: 'before' },
            { id: 'middle-static-id', position: 'before' },
            { id: 'second-document-id', position: 'before' }
          ]
        })
      );

      await resultPromise;
    });

    it('ignores dynamic attachment objects', async () => {
      const formKey = 'test_form_key';
      const integrationClient = createQuikClient(formKey);
      Object.assign(fieldValues, {
        quik_attachment_ids: [{ id: 'document-id', position: 'before' }]
      });

      const resultPromise = integrationClient.generateQuikEnvelopes({
        form_fill_type: 'pdf',
        attachments: [
          { id: 'static-id', position: 'before' },
          {
            id: '__quik_dynamic_attachments__',
            position: 'before',
            field_key: 'quik_attachment_ids'
          }
        ]
      });

      expect(requestBody()).toEqual(
        expect.objectContaining({
          attachments: [{ id: 'static-id', position: 'before' }]
        })
      );

      await resultPromise;
    });
  });

  describe('generateEnvelopes', () => {
    it('lets the server resolve saved container actions without dropping overlay signers', async () => {
      const client = new IntegrationClient('test_form_key');
      const response = {
        editor_mode: 'overlay',
        documents: [{ envelope_id: 'env-1', pdf_url: 'https://x/1.pdf' }]
      };
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue(response)
      });
      Object.assign(fieldValues, { signer_field: 'filler@example.com' });

      const result = await client.generateEnvelopes({
        envelope_action: 'open_in_editor',
        editor_mode: 'container-abc',
        documents: ['word', 'slides'],
        envelope_signer_field_key: 'signer_field',
        editor_toolbar_actions: ['sign', 'download', 'save'],
        run_async: false
      });

      expect(requestBody()).toEqual(
        expect.objectContaining({
          envelope_action: 'open_in_editor',
          editor_mode: 'container-abc',
          editor_toolbar_actions: ['sign', 'download', 'save'],
          signers: [
            { document_id: 'word', email: 'filler@example.com', filler: true },
            { document_id: 'slides', email: 'filler@example.com', filler: true }
          ]
        })
      );
      expect(result).toEqual(response);
    });

    it('forwards signer exclusions, names, copy-specific signers, SMS and all-copy defaults to the API', async () => {
      const client = new IntegrationClient('test_form_key');
      const signers = [
        {
          document_id: 'aaf',
          role_id: 'owner',
          repeat_index: 0,
          email: 'shared@example.com',
          name: 'John',
          excluded_documents: ['internal'],
          signer_id: 'client-john',
          phone: '+15551234567',
          filler: false
        },
        {
          document_id: 'aaf',
          role_id: 'owner',
          repeat_index: 1,
          email: 'shared@example.com',
          name: 'Mary',
          excluded_documents: [],
          signer_id: 'client-mary',
          filler: false
        },
        {
          document_id: 'aaf',
          role_id: 'advisor',
          email: 'advisor@example.com',
          name: 'Alyssa Advisor',
          filler: false
        }
      ];
      for (const envelopeAction of ['open_in_editor', 'sign']) {
        signers[1].email =
          envelopeAction === 'sign' ? 'mary@example.com' : 'shared@example.com';
        global.fetch.mockImplementation(async (_url, options) => ({
          ok: true,
          json: jest.fn().mockResolvedValue({
            generation_id: JSON.parse(options.body).generation_id,
            documents: [
              { envelope_id: 'agreement-copy' },
              { envelope_id: 'internal-copy' }
            ],
            signer_exclusions: [
              {
                email: 'shared@example.com',
                signer_id: 'client-john',
                excluded_envelope_ids: ['internal-copy']
              }
            ]
          })
        }));
        await client.generateEnvelopes({
          documents: [
            {
              kind: 'quik',
              forms: [
                { id: 44249, fields: {}, signerIds: { '1own': 'client-john' } }
              ]
            },
            'aaf'
          ],
          repeatable: true,
          merge_groups: [['aaf']],
          cc_recipients: [
            { email: 'cc@example.com', excluded_packets: ['advisory'] }
          ],
          draft: envelopeAction === 'sign',
          sign_method: 'docusign',
          envelope_action: envelopeAction,
          editor_toolbar_actions: ['draft'],
          envelope_signers: signers,
          run_async: false
        });
        const calls = global.fetch.mock.calls;
        const body = JSON.parse(
          calls.findLast(([url]) => url.includes('/generate/'))[1].body
        );
        expect(body.signers).toEqual(
          signers.map(
            ({ excluded_documents: excludedDocuments, ...entry }) => ({
              ...entry,
              ...(excludedDocuments?.length
                ? { excluded_documents: excludedDocuments }
                : {})
            })
          )
        );
        if (envelopeAction === 'sign')
          expect(
            JSON.parse(calls[calls.length - 1][1].body).signer_exclusions
          ).toEqual([
            {
              email: 'shared@example.com',
              signer_id: 'client-john',
              excluded_envelope_ids: ['internal-copy']
            }
          ]);
        expect(body.merge_groups).toEqual([['aaf']]);
        // Review and the direct-send preflight both need the scoped ID.
        expect(body.generation_id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        );
        expect(body.cc_recipients[0].excluded_packets).toEqual(['advisory']);
        if (envelopeAction === 'sign') {
          expect(
            JSON.parse(calls[calls.length - 1][1].body).cc_recipients
          ).toEqual([{ email: 'cc@example.com' }]);
        }
        expect(body.repeatable).toBe(true);
        if (envelopeAction === 'sign') {
          expect(body).not.toHaveProperty('draft');
          expect(JSON.parse(calls[calls.length - 1][1].body).draft).toBe(true);
        }
        expect(body.sign_method).toBe('docusign');
        expect(body.documents).toEqual([
          {
            kind: 'quik',
            forms: [
              { id: 44249, fields: {}, signer_ids: { '1own': 'client-john' } }
            ]
          },
          'aaf'
        ]);
      }
    });

    it('calls document generate endpoint with correct parameters', async () => {
      // Arrange
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        envelope_signer_field_key: 'signer_field',
        documents: ['doc1', 'doc2'],
        repeatable: true,
        run_async: false,
        envelope_action: 'download'
      };

      Object.assign(fieldValues, { signer_field: 'test@example.com' });

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['file1.pdf', 'file2.pdf'] })
      });

      // Act
      const result = await integrationClient.generateEnvelopes(action);

      // Assert
      expect(requestUrl()).toBe(`${API_URL}document/form/generate/`);
      expect(requestMethod()).toBe('POST');
      expect(requestBody()).toEqual(
        expect.objectContaining({
          form_key: formKey,
          fuser_key: 'test_user_id',
          documents: action.documents,
          run_async: false,
          // Anything other than "sign" fills instead.
          envelope_action: 'fill',
          // A document with no role falls back to the shared signer field,
          // and role_id is left off rather than nulled. That email is the
          // filler's own, so they sign it themselves.
          signers: [
            { document_id: 'doc1', email: 'test@example.com', filler: true },
            { document_id: 'doc2', email: 'test@example.com', filler: true }
          ],
          repeatable: true
        })
      );
      expect(result).toEqual({ files: ['file1.pdf', 'file2.pdf'] });
    });

    it('routes a merge_groups action directly and forwards the groups', async () => {
      // client-utils' generateFormDocuments can't forward merge_groups, so
      // the action must take the direct generate call.
      const integrationClient = new IntegrationClient('test_form_key');
      const action = {
        documents: ['doc1', 'doc2'],
        run_async: false,
        envelope_action: 'download',
        merge_groups: [['doc1', 'doc2']],
        merged_file_name: 'packet'
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['merged.pdf'] })
      });

      const result = await integrationClient.generateEnvelopes(action);

      expect(requestUrl()).toBe(`${API_URL}document/form/generate/`);
      expect(requestBody()).toEqual(
        expect.objectContaining({
          documents: ['doc1', 'doc2'],
          envelope_action: 'fill',
          merge_groups: [['doc1', 'doc2']],
          merged_file_name: 'packet'
        })
      );
      expect(result).toEqual({ files: ['merged.pdf'] });
    });

    it('does not treat a plain action as an editor action (regression)', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        documents: ['doc1'],
        run_async: false
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['file1.pdf'] })
      });

      await integrationClient.generateEnvelopes(action);

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.envelope_action).not.toBe('open_in_editor');
    });

    it('sends the open_in_editor action to the generate endpoint directly and returns the sync payload', async () => {
      // Arrange: client-utils' generateFormDocuments can't forward unknown
      // params, so the editor action must be sent via a direct call.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        envelope_signer_field_key: 'signer_field',
        documents: ['doc1', 'doc2'],
        repeatable: true,
        run_async: false,
        envelope_action: 'open_in_editor'
      };

      Object.assign(fieldValues, { signer_field: 'test@example.com' });

      const documentsPayload = {
        documents: [
          { envelope_id: 'env-1', pdf_url: 'https://x/1.pdf', type: 'form' }
        ],
        expires_at: '2026-07-15T00:00:00Z'
      };
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue(documentsPayload)
      });

      // Act
      const result = await integrationClient.generateEnvelopes(action);

      // Assert
      expect(global.fetch).toHaveBeenCalledWith(
        `${API_URL}document/form/generate/`,
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Token test_sdk_key'
          },
          method: 'POST',
          body: JSON.stringify({
            form_key: formKey,
            fuser_key: 'test_user_id',
            documents: action.documents,
            run_async: false,
            envelope_action: 'open_in_editor',
            merge_docs: false,
            editor_toolbar_actions: [],
            signers: [
              { document_id: 'doc1', email: 'test@example.com', filler: true },
              { document_id: 'doc2', email: 'test@example.com', filler: true }
            ],
            repeatable: true
          }),
          cache: 'no-store',
          keepalive: false
        }
      );
      expect(result).toEqual(documentsPayload);
    });

    it.each([
      [undefined, 'overlay'],
      ['container-abc', 'overlay'],
      ['container-abc', 'container-abc']
    ])(
      'polls an editor request for %s resolved to %s',
      async (requestedMode, resolvedMode) => {
        const formKey = 'test_form_key';
        const integrationClient = new IntegrationClient(formKey);
        integrationClient.ENVELOPE_CHECK_INTERVAL = 1;
        integrationClient.ENVELOPE_MAX_TIME = 20;
        const action = {
          documents: ['doc1'],
          run_async: true,
          envelope_action: 'open_in_editor',
          editor_mode: requestedMode
        };

        const completePayload = {
          editor_mode: resolvedMode,
          ...(resolvedMode === 'overlay'
            ? {
                documents: [
                  { envelope_id: 'env-1', pdf_url: 'https://x/1.pdf' }
                ]
              }
            : {
                envelopes: [
                  { id: 'env-1', type: 'pptx', file: 'https://x/1.pptx' }
                ]
              }),
          expires_at: '2026-07-15T00:00:00Z',
          status: 'complete'
        };

        global.fetch
          .mockResolvedValueOnce({
            ok: true,
            json: jest.fn().mockResolvedValue({ status: 'running' })
          })
          .mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: jest.fn().mockResolvedValue(completePayload)
          });

        const result = await integrationClient.generateEnvelopes(action);

        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(global.fetch.mock.calls[1][0]).toBe(
          `${API_URL}document/form/generate/poll/?fid=test_user_id&dids=${action.documents}`
        );
        expect(result).toEqual(completePayload);
      }
    );

    it('polls with canonical cache keys for a mixed template/quik/upload array', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      integrationClient.ENVELOPE_CHECK_INTERVAL = 1;
      integrationClient.ENVELOPE_MAX_TIME = 20;
      const action = {
        documents: [
          'doc1',
          { kind: 'quik' },
          { kind: 'file_upload', field_id: 'f1' },
          'doc2'
        ],
        run_async: true,
        envelope_action: 'open_in_editor'
      };

      const completePayload = {
        documents: [{ envelope_id: 'env-1', pdf_url: 'https://x/1.pdf' }],
        status: 'complete'
      };

      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue({ status: 'running' })
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: jest.fn().mockResolvedValue(completePayload)
        });

      await integrationClient.generateEnvelopes(action);

      // Must mirror the backend document_cache_keys, not "[object Object]".
      expect(global.fetch.mock.calls[1][0]).toBe(
        `${API_URL}document/form/generate/poll/?fid=test_user_id&dids=doc1,quik,file_upload:f1,doc2`
      );
    });

    it('rejects source objects on a document editor container', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      const result = await integrationClient.generateEnvelopes({
        editor_mode: 'container-abc',
        documents: ['doc1', { kind: 'file_upload', field_id: 'f1' }]
      });

      expect(result.status).toBe('error');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('sends template objects to a document editor container as plain ids', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: [] })
      });

      await integrationClient.generateEnvelopes({
        editor_mode: 'container-abc',
        run_async: false,
        documents: ['doc1', { kind: 'template', document_id: 'doc2' }]
      });

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.documents).toEqual(['doc1', 'doc2']);
    });

    it('only gives template documents the shared signer field', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      const action = {
        envelope_signer_field_key: 'signer_field',
        documents: [
          'doc1',
          { kind: 'quik' },
          { kind: 'file_upload', field_id: 'f1' },
          { kind: 'template', document_id: 'doc2' },
          // Kind-less, as the backend accepts it, is a template too.
          { document_id: 'doc3' }
        ],
        run_async: false
      };
      Object.assign(fieldValues, { signer_field: 'test@example.com' });
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: [] })
      });

      await integrationClient.generateEnvelopes(action);

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.documents).toEqual(action.documents);
      expect(body.signers).toEqual([
        { document_id: 'doc1', email: 'test@example.com', filler: true },
        { document_id: 'doc2', email: 'test@example.com', filler: true },
        { document_id: 'doc3', email: 'test@example.com', filler: true }
      ]);
    });

    it('asks the review generate to restore attachments only when the action allows them', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ documents: [], expires_at: 'x' })
      });
      const action = {
        documents: ['doc1'],
        envelope_action: 'open_in_editor'
      };

      await integrationClient.generateEnvelopes({
        ...action,
        editor_allow_attachments: true
      });
      await integrationClient.generateEnvelopes(action);
      // A container editor never offers attachments, whatever the flag says.
      await integrationClient.generateEnvelopes({
        ...action,
        editor_mode: 'container-1',
        editor_allow_attachments: true
      });

      expect(requestBody(0).editor_allow_attachments).toBe(true);
      expect(requestBody(1)).not.toHaveProperty('editor_allow_attachments');
      expect(requestBody(2)).not.toHaveProperty('editor_allow_attachments');
    });

    it('marks a builder preview so the backend reads the unpublished gate', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ documents: [], expires_at: 'x' })
      });
      const action = {
        documents: ['doc1'],
        envelope_action: 'open_in_editor',
        editor_allow_attachments: true
      };

      await new IntegrationClient('k', undefined, true).generateEnvelopes(
        action
      );
      await new IntegrationClient('k').generateEnvelopes(action);

      expect(requestBody(0).form_draft).toBe(true);
      expect(requestBody(1)).not.toHaveProperty('form_draft');
    });

    it('surfaces an error response from the review generate endpoint', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        documents: ['doc1'],
        run_async: false,
        envelope_action: 'open_in_editor'
      };

      global.fetch.mockResolvedValue({
        ok: false,
        json: jest.fn().mockResolvedValue({ error: 'Envelope limit exceeded' })
      });

      const result = await integrationClient.generateEnvelopes(action);

      expect(result).toEqual({
        status: 'error',
        message: 'Envelope limit exceeded'
      });
    });

    it.each([true, false, undefined])(
      'forwards draft=%s and preserves the DocuSign result',
      async (draft) => {
        const integrationClient = new IntegrationClient('test_form_key');
        const response = {
          docusign_envelope_id: 'ds-1',
          status: draft ? 'created' : 'sent'
        };
        global.fetch.mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue(response)
        });
        const result = await integrationClient.generateEnvelopes({
          documents: ['doc1'],
          sign_method: 'docusign',
          envelope_action: 'sign',
          draft,
          run_async: false,
          envelope_signers: [
            {
              document_id: 'doc1',
              role_id: 'owner',
              email: 'owner@example.com'
            }
          ]
        });
        const [url, options] = global.fetch.mock.calls[0];
        expect(url).toBe(`${API_URL}document/form/generate/`);
        const body = JSON.parse(options.body);
        expect(body.draft).toBe(draft);
        expect(body.sign_method).toBe('docusign');
        expect(body.envelope_action).toBe('sign');
        expect(body.editor_toolbar_actions).toBeUndefined();
        expect(body.signers).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              document_id: 'doc1',
              role_id: 'owner',
              email: 'owner@example.com'
            })
          ])
        );
        expect(result).toEqual(response);
      }
    );

    it('sends sign_method to the generate endpoint directly for a plain docusign sign', async () => {
      // client-utils' generateFormDocuments can't forward sign_method any
      // more than it can the editor action, so a docusign sign action must
      // also route through the direct call even outside the review flow.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        documents: ['doc1'],
        run_async: false,
        sign_method: 'docusign'
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest
          .fn()
          .mockResolvedValue({ docusign_envelope_id: 'ds-1', status: 'sent' })
      });

      const result = await integrationClient.generateEnvelopes(action);

      const [url, options] = global.fetch.mock.calls[0];
      expect(url).toBe(`${API_URL}document/form/generate/`);
      const body = JSON.parse(options.body);
      expect(body.sign_method).toBe('docusign');
      expect(body.envelope_action).toBe('sign');
      expect(body.editor_toolbar_actions).toBeUndefined();
      expect(result).toEqual({
        docusign_envelope_id: 'ds-1',
        status: 'sent'
      });
    });

    it.each([
      undefined,
      [],
      ['copy@example.com'],
      [
        {
          email: 'custodian@example.com',
          name: 'Custodian',
          excluded_documents: [0]
        }
      ]
    ])(
      'forwards conditional CCs through generation and review finalization: %j',
      async (ccRecipients) => {
        const integrationClient = new IntegrationClient('test_form_key');
        global.fetch.mockResolvedValue({
          ok: true,
          json: jest
            .fn()
            .mockResolvedValue({ documents: [], docusign_envelope_id: 'ds-cc' })
        });
        const action = {
          documents: ['doc1', 'doc2'],
          run_async: false,
          sign_method: 'docusign',
          envelope_action: 'open_in_editor',
          cc_recipients: ccRecipients
        };
        await integrationClient.generateEnvelopes(action);
        for (const options of [
          { draft: true },
          { draft: true, refreshDraft: true },
          { draft: false }
        ]) {
          await integrationClient.finalizeEnvelopeReview(action, {
            envelopes: [{ envelopeId: 'env-cc' }],
            envelopeAction: 'sign',
            ...options
          });
        }
        for (const [, options] of global.fetch.mock.calls) {
          const body = JSON.parse(options.body);
          if (ccRecipients === undefined)
            expect(body).not.toHaveProperty('cc_recipients');
          else expect(body.cc_recipients).toEqual(ccRecipients);
        }
      }
    );

    it('forwards email subject and blurb, omitting them when unset', async () => {
      const integrationClient = new IntegrationClient('test_form_key');

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'ds-2' })
      });

      await integrationClient.generateEnvelopes({
        documents: ['doc1'],
        run_async: false,
        sign_method: 'docusign',
        email_subject: 'Please sign this',
        email_blurb: 'Two signatures needed.',
        notification: { reminders: { enabled: true, delay: 2, frequency: 3 } },
        sms_authentication: false,
        source_element_id: 'button-1',
        custom_fields: { account_submission_id: 'account-123' }
      });
      let body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.sms_authentication).toBe(false);
      expect(body.source_element_id).toBe('button-1');
      expect(body.email_subject).toBe('Please sign this');
      expect(body.email_blurb).toBe('Two signatures needed.');
      expect(body.notification).toEqual({
        reminders: { enabled: true, delay: 2, frequency: 3 }
      });
      expect(body.custom_fields).toEqual({
        account_submission_id: 'account-123'
      });

      // Omitted rather than sent empty, so the backend's default subject wins
      global.fetch.mockClear();
      await integrationClient.generateEnvelopes({
        documents: ['doc1'],
        run_async: false,
        sign_method: 'docusign'
      });
      body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.email_subject).toBeUndefined();
      expect(body.email_blurb).toBeUndefined();
      expect(body.notification).toBeUndefined();
      expect(body.sms_authentication).toBeUndefined();
      expect(body.source_element_id).toBeUndefined();
      expect(body.custom_fields).toBeUndefined();
    });

    it('ignores the form signer field for a docusign sign, keeping the role mappings', async () => {
      // The field names whoever signs inline, in the form. Nobody does on
      // DocuSign - it mails every recipient itself, from the role mappings -
      // so routing to that field on top of the roles would send the documents
      // to someone the designer never listed as a signer.
      const integrationClient = new IntegrationClient('test_form_key');
      Object.assign(fieldValues, {
        signer_field: 'filler@example.com',
        buyer_field: 'buyer@example.com'
      });
      const base = {
        documents: ['doc1', 'doc2'],
        run_async: false,
        sign_method: 'docusign',
        envelope_signer_field_key: 'signer_field',
        envelope_signers: [
          { document_id: 'doc1', role_id: 'role-1', field_key: 'buyer_field' }
        ]
      };
      // Both shapes reach DocuSign: the direct sign, and the editor whose
      // envelope action carries no outcome of its own.
      const actions = [
        base,
        {
          ...base,
          envelope_action: 'open_in_editor',
          editor_toolbar_actions: ['draft']
        }
      ];

      for (const action of actions) {
        global.fetch.mockResolvedValue({
          ok: true,
          json: jest
            .fn()
            .mockResolvedValue({ docusign_envelope_id: 'ds-1', status: 'sent' })
        });

        await integrationClient.generateEnvelopes(action);

        const calls = global.fetch.mock.calls;
        const body = JSON.parse(calls[calls.length - 1][1].body);
        // Only the mapped role, and doc2 - which has no mapping - picks up
        // nobody rather than falling back to the form signer field.
        expect(body.signers).toEqual([
          {
            document_id: 'doc1',
            role_id: 'role-1',
            email: 'buyer@example.com',
            filler: false
          }
        ]);
      }

      delete fieldValues.signer_field;
      delete fieldValues.buyer_field;
    });

    it('surfaces a rejected SMS phone as the field message', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      const message =
        "The mobile number for SMS verification isn't valid (123). Enter the full number with the country code, for example 15555550100 or +1 555 555 0100.";
      global.fetch.mockResolvedValue({
        ok: false,
        status: 400,
        json: jest.fn().mockResolvedValue({ signers: [{ phone: [message] }] })
      });
      const result = await integrationClient.generateEnvelopes({
        documents: ['doc1'],
        run_async: false,
        sign_method: 'docusign',
        envelope_signers: [
          {
            document_id: 'doc1',
            role_id: 'role-1',
            email: 'buyer@example.com',
            phone: '123'
          }
        ]
      });
      expect(result.message).toBe(message);

      // Editor finalize returns the same error as a top-level list.
      global.fetch.mockResolvedValue({
        ok: false,
        status: 400,
        json: jest.fn().mockResolvedValue([{ phone: [message] }])
      });
      await expect(integrationClient.finalizeEnvelope('env-1')).rejects.toThrow(
        message
      );

      // Any other field error reads the same way instead of "[object Object]".
      global.fetch.mockResolvedValue({
        ok: false,
        status: 400,
        json: jest.fn().mockResolvedValue({
          email_subject: ['Ensure this field has no more than 256 characters.']
        })
      });
      const subjectResult = await integrationClient.generateEnvelopes({
        documents: ['doc1'],
        run_async: false,
        sign_method: 'docusign'
      });
      expect(subjectResult.message).toBe(
        'Ensure this field has no more than 256 characters.'
      );
    });

    it('sends sign_method alongside the editor action when both are present', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        documents: ['doc1'],
        run_async: false,
        envelope_action: 'open_in_editor',
        editor_toolbar_actions: ['sign'],
        sign_method: 'docusign'
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          documents: [{ envelope_id: 'env-1', pdf_url: 'https://x/1.pdf' }],
          expires_at: '2026-07-15T00:00:00Z'
        })
      });

      await integrationClient.generateEnvelopes(action);

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.sign_method).toBe('docusign');
      expect(body.envelope_action).toBe('open_in_editor');
      expect(body.editor_toolbar_actions).toEqual(['sign']);
    });

    it('does not send sign_method when the action omits it (regression)', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        documents: ['doc1'],
        run_async: false,
        envelope_action: 'open_in_editor'
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          documents: [{ envelope_id: 'env-1', pdf_url: 'https://x/1.pdf' }],
          expires_at: '2026-07-15T00:00:00Z'
        })
      });

      await integrationClient.generateEnvelopes(action);

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.sign_method).toBeUndefined();
    });

    it('routes a plain action with a quik document item through the direct call so the poll keys match', async () => {
      // client-utils' generateFormDocuments interpolates the raw documents
      // array into its poll URL, so {kind:'quik'} would become
      // "[object Object]" and never match the backend's cache keys — the
      // documents generate and then the first poll 400s. No review, no
      // docusign: this is the plain Feathery-sign / download / save path.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        documents: ['doc1', { kind: 'quik' }],
        run_async: false,
        envelope_action: 'download'
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['merged.pdf'] })
      });

      await integrationClient.generateEnvelopes(action);

      const [url, options] = global.fetch.mock.calls[0];
      expect(url).toBe(`${API_URL}document/form/generate/`);
      expect(JSON.parse(options.body).documents).toEqual([
        'doc1',
        { kind: 'quik' }
      ]);
    });

    it('routes a non-docusign sign_method through the library path, not the direct call (regression)', async () => {
      // Only sign_method: 'docusign' needs the direct call to carry the flag
      // through; other sign_method values (e.g. Feathery's own hosted eSign)
      // must still go through @feathery/client-utils' generateFormDocuments,
      // same as when sign_method is absent entirely.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        envelope_signer_field_key: 'signer_field',
        documents: ['doc1', 'doc2'],
        repeatable: true,
        run_async: false,
        envelope_action: 'download',
        sign_method: 'feathery',
        envelope_signers: [
          {
            document_id: 'doc1',
            email: 'test@example.com',
            signer_id: '',
            name: 'Legacy name'
          }
        ]
      };

      Object.assign(fieldValues, { signer_field: 'test@example.com' });

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['file1.pdf', 'file2.pdf'] })
      });

      await expect(
        integrationClient.generateEnvelopes({
          ...action,
          envelope_signers: [
            { ...action.envelope_signers[0], signer_id: 'person' }
          ]
        })
      ).rejects.toThrow(/signer IDs require/);
      expect(global.fetch).not.toHaveBeenCalled();
      const result = await integrationClient.generateEnvelopes(action);

      expect(global.fetch).toHaveBeenCalledWith(
        `${API_URL}document/form/generate/`,
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Token test_sdk_key'
          },
          method: 'POST',
          body: JSON.stringify({
            form_key: formKey,
            fuser_key: 'test_user_id',
            documents: action.documents,
            run_async: false,
            envelope_action: 'fill',
            merge_docs: false,
            signers: [
              { document_id: 'doc1', email: 'test@example.com', filler: true },
              { document_id: 'doc2', email: 'test@example.com', filler: true }
            ],
            repeatable: true
          }),
          cache: 'no-store',
          keepalive: true
        }
      );
      expect(result).toEqual({ files: ['file1.pdf', 'file2.pdf'] });
    });

    it('sends a mixed template/quik documents array verbatim on the direct path', async () => {
      // The unified Generate Documents action carries a polymorphic ordered
      // `documents` array: template UUID strings plus at most one
      // `{kind:'quik'}` dict. The direct (review/docusign) path must forward it
      // to the generate endpoint exactly as configured, without reshaping.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const mixedDocuments = [
        'uuid-1',
        {
          kind: 'quik',
          forms: [
            { id: 44249, fields: { '1own.FName': 'First' } },
            { id: 44249, fields: {} }
          ]
        },
        'uuid-2'
      ];
      const action = {
        documents: mixedDocuments,
        run_async: false,
        envelope_action: 'open_in_editor'
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          documents: [{ envelope_id: 'env-1', pdf_url: 'https://x/1.pdf' }],
          expires_at: '2026-07-15T00:00:00Z'
        })
      });

      await integrationClient.generateEnvelopes(action);

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.documents).toEqual(mixedDocuments);
    });

    it('sends a mixed template/quik documents array verbatim on the library path', async () => {
      // The library path (@feathery/client-utils generateFormDocuments) is used
      // when neither the review step nor a docusign sign_method is requested; it
      // must forward the same polymorphic array unchanged.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const mixedDocuments = ['uuid-1', { kind: 'quik' }, 'uuid-2'];
      const action = {
        documents: mixedDocuments,
        run_async: false
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['file1.pdf'] })
      });

      await integrationClient.generateEnvelopes(action);

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.documents).toEqual(mixedDocuments);
    });

    it('forwards a hub association on both generate paths, omitting it when unset', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: [], documents: [] })
      });
      const hubAssociation = {
        hubId: 'hub-1',
        entryId: 'entry-1',
        label: 'NDA'
      };
      const actions = [
        { documents: ['doc1'], run_async: false },
        {
          documents: ['doc1'],
          run_async: false,
          envelope_action: 'open_in_editor'
        }
      ];

      for (const [call, action] of actions.entries()) {
        await integrationClient.generateEnvelopes(action);
        expect(requestBody(call * 2)).not.toHaveProperty('hub_association');
        await integrationClient.generateEnvelopes({
          ...action,
          hub_association: hubAssociation
        });
        expect(requestBody(call * 2 + 1).hub_association).toEqual({
          hub_id: 'hub-1',
          entry_id: 'entry-1',
          label: 'NDA'
        });
      }
    });
  });

  describe('finalizeEnvelopeReview', () => {
    const baseAction = { form_key: 'test_form_key' };

    const errorBody = [{ message: 'No', code: 'default-error' }];
    const verdict = (value) => ({
      get: (name) =>
        name.toLowerCase() === 'x-finalize-verdict' ? value : null
    });

    it.each([
      [400, 'refused', true],
      [400, 'Refused', true],
      [400, null, false],
      [429, null, false],
      [408, null, false],
      [500, null, false]
    ])(
      'flags a %s finalize response with verdict %s as refused: %s',
      async (status, header, rejected) => {
        global.fetch.mockResolvedValue({
          ok: false,
          status,
          headers: verdict(header),
          json: jest.fn().mockResolvedValue(errorBody)
        });

        const result = await new IntegrationClient(
          'test_form_key'
        ).finalizeEnvelopeReview(baseAction, {
          envelopes: [{ envelopeId: 'env-1' }],
          envelopeAction: 'sign'
        });

        expect(result.status).toBe('error');
        expect(result.message).toBe('No');
        expect(!!result.rejected).toBe(rejected);
      }
    );

    it.each([
      // The cached refusal, re-raised by the poll view with its verdict.
      [400, 'refused', true],
      // Poll-level failures and maybe-sent errors carry no verdict.
      [400, null, false],
      [429, null, false],
      [404, null, false]
    ])(
      'flags an async finalize whose poll returns %s with verdict %s as refused: %s',
      async (status, header, rejected) => {
        const integrationClient = new IntegrationClient('test_form_key');
        integrationClient.FINALIZE_CHECK_INTERVAL = 1;
        integrationClient.FINALIZE_MAX_TIME = 20;
        global.fetch
          .mockResolvedValueOnce({
            ok: true,
            status: 201,
            json: jest.fn().mockResolvedValue({})
          })
          .mockResolvedValueOnce({
            ok: false,
            status,
            headers: verdict(header),
            json: jest
              .fn()
              .mockResolvedValue([
                { message: 'An attachment was removed.', code: 'default-error' }
              ])
          });

        const result = await integrationClient.finalizeEnvelopeReview(
          { ...baseAction, run_async: true },
          { envelopes: [{ envelopeId: 'env-1' }], envelopeAction: 'sign' }
        );

        expect(result.status).toBe('error');
        expect(result.message).toBe('An attachment was removed.');
        expect(!!result.rejected).toBe(rejected);
      }
    );

    it('sends the reviewed envelopes to the finalize endpoint and returns files for download', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = { ...baseAction, run_async: false };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['merged.pdf'] })
      });

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'download'
      });

      expect(global.fetch).toHaveBeenCalledWith(
        `${API_URL}document/form/finalize/`,
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Token test_sdk_key'
          },
          method: 'POST',
          body: JSON.stringify({
            form_key: formKey,
            fuser_key: 'test_user_id',
            envelopes: [{ envelope_id: 'env-1' }],
            envelope_action: 'download',
            merge_docs: false,
            draft: false,
            run_async: false
          }),
          cache: 'no-store',
          keepalive: false
        }
      );
      expect(result).toEqual({ files: ['merged.pdf'] });
    });

    it('sends refresh_draft only when the review asks to refresh its draft', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ status: 'created' })
      });
      const finalize = (refreshDraft) =>
        integrationClient.finalizeEnvelopeReview(
          { ...baseAction, run_async: false, sign_method: 'docusign' },
          {
            envelopes: [{ envelopeId: 'env-1' }],
            envelopeAction: 'sign',
            draft: true,
            refreshDraft
          }
        );

      await finalize(true);
      await finalize(false);

      const bodies = global.fetch.mock.calls.map(([, options]) =>
        JSON.parse(options.body)
      );
      expect(bodies[0].refresh_draft).toBe(true);
      expect(bodies[1]).not.toHaveProperty('refresh_draft');
    });

    it('never sends signer_email on finalize (removed from the final contract)', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        ...baseAction,
        run_async: false,
        envelope_signer_field_key: 'signer_field'
      };
      Object.assign(fieldValues, { signer_field: 'signer@example.com' });

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['signed.pdf'] })
      });

      await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'sign'
      });

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.envelopes).toEqual([{ envelope_id: 'env-1' }]);
      expect(body.signer_email).toBeUndefined();
      expect(body.envelope_action).toBe('sign');
      expect(body.email_subject).toBeUndefined();
    });

    it('forwards review exclusions on Draft and Sign', async () => {
      const client = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ status: 'complete' })
      });
      const signerExclusions = [
        {
          email: 'client@example.com',
          excluded_envelope_ids: ['internal-copy']
        }
      ];
      for (const options of [
        { draft: true },
        { draft: true, refreshDraft: true },
        { draft: false }
      ]) {
        await client.finalizeEnvelopeReview(
          {
            run_async: false,
            sign_method: 'docusign',
            merge_groups: [['agreement']],
            cc_recipients: [
              { email: 'cc@example.com', excluded_packets: ['advisory'] }
            ]
          },
          {
            envelopes: [
              { envelopeId: 'agreement-copy' },
              { envelopeId: 'internal-copy' }
            ],
            envelopeAction: 'sign',
            ...options,
            signerExclusions
          }
        );
        const calls = global.fetch.mock.calls;
        expect(
          JSON.parse(calls[calls.length - 1][1].body).signer_exclusions
        ).toEqual(signerExclusions);
      }
    });

    it('isolates merged review polling and refuses another request or an old server response', async () => {
      const client = new IntegrationClient('test_form_key');
      const options = {
        documentIds: ['agreement', 'internal'],
        signers: [
          { email: 'client@example.com', excluded_documents: ['internal'] }
        ],
        mergeGroups: [['agreement']],
        signMethod: 'docusign',
        envelopeAction: 'sign',
        toolbarActions: ['draft'],
        repeatable: false,
        mergeDocs: false,
        openInEditor: true
      };
      for (const echoedId of [undefined, 'another-request']) {
        global.fetch.mockClear();
        global.fetch.mockResolvedValue({
          ok: true,
          json: async () => ({
            documents: [{ envelope_id: 'wrong' }],
            generation_id: echoedId
          })
        });
        await expect(
          client.generateEnvelopesForEditor({ ...options, runAsync: false })
        ).resolves.toMatchObject({
          status: 'error',
          message: expect.stringContaining('did not match')
        });
        expect(global.fetch).toHaveBeenCalledTimes(1);
      }
      let generationId;
      global.fetch.mockImplementation(async (_url, init) => {
        generationId = JSON.parse(init.body).generation_id;
        return { ok: true, json: async () => ({}) };
      });
      const poll = jest
        .spyOn(client, 'pollUntilComplete')
        .mockImplementation(async () => ({
          generation_id: generationId,
          documents: [{ envelope_id: 'right' }],
          signer_exclusions: [
            { email: 'client@example.com', excluded_envelope_ids: ['internal'] }
          ]
        }));
      await expect(
        client.generateEnvelopesForEditor({ ...options, runAsync: true })
      ).resolves.toMatchObject({ documents: [{ envelope_id: 'right' }] });
      expect(poll.mock.calls[0][0]).toContain(`&generation_id=${generationId}`);
      poll.mockRestore();
    });

    it('derives the grouped generation id from the request so duplicates still share the lock', async () => {
      const client = new IntegrationClient('test_form_key');
      const sentIds = [];
      global.fetch.mockImplementation(async (url, init) => {
        const id = JSON.parse(init.body).generation_id;
        if (url.includes('/generate/')) sentIds.push(id);
        return {
          ok: true,
          json: async () => ({
            generation_id: id,
            documents: [{ envelope_id: 'copy' }],
            signer_exclusions: [
              { email: 'client@example.com', excluded_envelope_ids: ['copy'] }
            ]
          })
        };
      });
      const options = {
        documentIds: ['agreement', 'internal'],
        signers: [
          { email: 'client@example.com', excluded_documents: ['internal'] }
        ],
        mergeGroups: [['agreement']],
        signMethod: 'docusign',
        envelopeAction: 'sign',
        toolbarActions: ['draft'],
        repeatable: false,
        mergeDocs: false,
        openInEditor: true,
        runAsync: false
      };
      await client.generateEnvelopesForEditor(options);
      await client.generateEnvelopesForEditor({ ...options });
      await client.generateEnvelopesForEditor({
        ...options,
        signers: [
          { email: 'client@example.com', excluded_documents: ['agreement'] }
        ]
      });
      await client.generateEnvelopesForEditor({
        ...options,
        signers: [],
        openInEditor: false
      });
      // Direct sends with exclusions: Draft and Send must not share a result.
      await client.generateEnvelopesForEditor({
        ...options,
        openInEditor: false,
        draft: true
      });
      await client.generateEnvelopesForEditor({
        ...options,
        openInEditor: false,
        draft: false
      });
      expect(sentIds[0]).toBeDefined();
      expect(sentIds[1]).toBe(sentIds[0]);
      expect(sentIds[2]).not.toBe(sentIds[0]);
      // A direct grouped send with no exclusions has no review to scope.
      expect(sentIds[3]).toBeUndefined();
      expect(sentIds[4]).toBeDefined();
      expect(sentIds[5]).toBeDefined();
      expect(sentIds[4]).not.toBe(sentIds[5]);
      await client.generateEnvelopesForEditor({
        ...options,
        signers: [
          { excluded_documents: ['internal'], email: 'client@example.com' }
        ]
      });
      await client.generateEnvelopesForEditor({
        ...options,
        mergeGroups: [['internal']]
      });
      await client.generateEnvelopesForEditor({
        ...options,
        ccRecipients: [
          { email: 'cc@example.com', excluded_packets: ['advisory'] }
        ]
      });
      expect(sentIds[6]).toBe(sentIds[0]);
      expect(sentIds[7]).not.toBe(sentIds[0]);
      expect(sentIds[8]).not.toBe(sentIds[0]);
    });

    it('polls the shared result when a duplicate grouped call loses the lock', async () => {
      const client = new IntegrationClient('test_form_key');
      let generationId;
      global.fetch.mockImplementation(async (_url, init) => {
        generationId = JSON.parse(init.body).generation_id;
        // The backend answers {} while an identical request is running.
        return { ok: true, json: async () => ({}) };
      });
      const poll = jest
        .spyOn(client, 'pollUntilComplete')
        .mockImplementation(async () => ({
          generation_id: generationId,
          documents: [{ envelope_id: 'shared' }]
        }));
      await expect(
        client.generateEnvelopesForEditor({
          documentIds: ['agreement'],
          signers: [],
          mergeGroups: [['agreement']],
          signMethod: 'docusign',
          envelopeAction: 'sign',
          toolbarActions: ['draft'],
          repeatable: false,
          mergeDocs: false,
          openInEditor: true,
          runAsync: false
        })
      ).resolves.toMatchObject({ documents: [{ envelope_id: 'shared' }] });
      expect(poll.mock.calls[0][0]).toContain(`&generation_id=${generationId}`);
      poll.mockRestore();
    });

    it('omits exclusions on Download and refuses review or direct send against an old backend', async () => {
      const client = new IntegrationClient('test_form_key');
      const signerExclusions = [
        {
          email: 'client@example.com',
          excluded_envelope_ids: ['internal-copy']
        }
      ];
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest
          .fn()
          .mockResolvedValue({ documents: [{ envelope_id: 'agreement-copy' }] })
      });
      await client.finalizeEnvelopeReview(
        { run_async: false, sign_method: 'docusign' },
        {
          envelopes: [{ envelopeId: 'agreement-copy' }],
          envelopeAction: 'download',
          signerExclusions
        }
      );
      expect(JSON.parse(global.fetch.mock.calls[0][1].body)).not.toHaveProperty(
        'signer_exclusions'
      );
      global.fetch.mockClear();
      const options = {
        documentIds: ['tpl-1'],
        signers: [
          { email: 'client@example.com', excluded_documents: ['internal-copy'] }
        ],
        runAsync: false,
        repeatable: false,
        toolbarActions: ['sign'],
        mergeDocs: false,
        envelopeAction: 'sign',
        signMethod: 'docusign'
      };
      for (const openInEditor of [true, false]) {
        await expect(
          client.generateEnvelopesForEditor({ ...options, openInEditor })
        ).resolves.toMatchObject({
          status: 'error',
          message: expect.stringContaining('not supported')
        });
      }
      expect(global.fetch.mock.calls).toHaveLength(2);
      expect(
        global.fetch.mock.calls.every(
          ([url, request]) =>
            url.includes('/generate/') &&
            JSON.parse(request.body).envelope_action === 'open_in_editor'
        )
      ).toBe(true);
    });

    it('forwards email subject and blurb to finalize', async () => {
      // An open_in_editor flow does not build the DocuSign envelope until the
      // filler presses Sign, so finalize has to carry them too.
      const integrationClient = new IntegrationClient('test_form_key');

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'ds-fin' })
      });

      await integrationClient.finalizeEnvelopeReview(
        {
          run_async: false,
          sign_method: 'docusign',
          email_subject: 'Signed, sealed',
          email_blurb: 'Last step.',
          notification: { expirations: { enabled: true, after: 30, warn: 5 } },
          sms_authentication: true,
          source_element_id: 'button-1',
          custom_fields: { account_submission_id: 'account-123' }
        },
        { envelopes: [{ envelopeId: 'env-1' }], envelopeAction: 'sign' }
      );

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.sms_authentication).toBe(true);
      expect(body.source_element_id).toBe('button-1');
      expect(body.email_subject).toBe('Signed, sealed');
      expect(body.email_blurb).toBe('Last step.');
      expect(body.notification).toEqual({
        expirations: { enabled: true, after: 30, warn: 5 }
      });
      expect(body.custom_fields).toEqual({
        account_submission_id: 'account-123'
      });
    });

    it('polls until complete when finalize runs async', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      integrationClient.FINALIZE_CHECK_INTERVAL = 1;
      integrationClient.FINALIZE_MAX_TIME = 20;
      const action = { ...baseAction, run_async: true };

      const completePayload = { status: 'complete', files: ['merged.pdf'] };

      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: jest.fn().mockResolvedValue({})
        })
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue({ status: 'incomplete' })
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: jest.fn().mockResolvedValue(completePayload)
        });

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'save'
      });

      expect(global.fetch).toHaveBeenCalledTimes(3);
      expect(global.fetch.mock.calls[1][0]).toBe(
        `${API_URL}document/form/finalize/poll/?fid=test_user_id&eids=env-1`
      );
      expect(result).toEqual(completePayload);
    });

    it('always polls for async finalize even if the initial POST response already looks file-shaped', async () => {
      // Regression for the old `data.files` early-return heuristic: the
      // real contract's immediate async POST response is always `{}` — the
      // client must key completion off `run_async` + the poll's
      // `status: 'complete'`, never off the shape of an intermediate body.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      integrationClient.FINALIZE_CHECK_INTERVAL = 1;
      integrationClient.FINALIZE_MAX_TIME = 20;
      const action = { ...baseAction, run_async: true };

      const completePayload = { status: 'complete', files: ['merged.pdf'] };

      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: jest.fn().mockResolvedValue({ files: ['stale.pdf'] })
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: jest.fn().mockResolvedValue(completePayload)
        });

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'download'
      });

      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(result).toEqual(completePayload);
    });

    it('rejects an empty envelopes list without making a network call (backend rejects [])', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = { ...baseAction, run_async: false };

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [],
        envelopeAction: 'download'
      });

      expect(global.fetch).not.toHaveBeenCalled();
      expect(result).toEqual({
        status: 'error',
        message: 'No envelopes to finalize'
      });
    });

    it('surfaces an error response from the finalize endpoint', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = { ...baseAction, run_async: false };

      global.fetch.mockResolvedValue({
        ok: false,
        json: jest.fn().mockResolvedValue({ error: 'Envelope expired' })
      });

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'sign'
      });

      expect(result).toEqual({
        status: 'error',
        message: 'Envelope expired'
      });
    });

    it('resolves with a timeout error when a poll body is not JSON, instead of hanging forever', async () => {
      // A gateway HTML 502 page makes response.json() throw. The poll loop
      // runs from a setTimeout inside the promise executor, so an unguarded
      // throw leaves the promise permanently unsettled and the caller's
      // spinner running until the user reloads.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      integrationClient.FINALIZE_CHECK_INTERVAL = 1;
      integrationClient.FINALIZE_MAX_TIME = 3;
      const action = { ...baseAction, run_async: true };

      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: jest.fn().mockResolvedValue({})
        })
        .mockResolvedValue({
          ok: false,
          status: 502,
          json: jest
            .fn()
            .mockRejectedValue(new SyntaxError('Unexpected token <'))
        });

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'download'
      });

      expect(result).toEqual({
        status: 'error',
        message: 'Document finalize took too long...'
      });
    });

    it('surfaces a failing poll response immediately instead of retrying to timeout', async () => {
      // The poll must run with parseResponse=false. With the default `true`,
      // client-utils' checkResponseSuccess throws on the 500, the loop's bare
      // catch swallows it as a "transient network error", and the caller waits
      // out FINALIZE_MAX_TIME only to be told it was slow rather than failed.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      integrationClient.FINALIZE_CHECK_INTERVAL = 1;
      integrationClient.FINALIZE_MAX_TIME = 20;
      const action = { ...baseAction, run_async: true };

      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: jest.fn().mockResolvedValue({})
        })
        .mockResolvedValue({
          ok: false,
          status: 500,
          json: jest.fn().mockResolvedValue({ error: 'Worker exploded' })
        });

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'download'
      });

      expect(result).toEqual({
        status: 'error',
        message: 'Worker exploded'
      });
      // POST + exactly one poll — no retry storm.
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('sends sign_method in the payload when present', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = {
        ...baseAction,
        run_async: false,
        sign_method: 'docusign'
      };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest
          .fn()
          .mockResolvedValue({ docusign_envelope_id: 'ds-1', status: 'sent' })
      });

      const result = await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'sign'
      });

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.sign_method).toBe('docusign');
      expect(result).toEqual({
        docusign_envelope_id: 'ds-1',
        status: 'sent'
      });
    });

    it('does not send sign_method when the action omits it (regression)', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = { ...baseAction, run_async: false };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['merged.pdf'] })
      });

      await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'env-1' }],
        envelopeAction: 'download'
      });

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.sign_method).toBeUndefined();
    });

    it('finalizes a quik-sourced review envelope with its envelope id unchanged', async () => {
      // Quik-sourced review documents produce real Envelope rows on the
      // backend, so their `envelope_id` is source-agnostic: finalize must send
      // it through verbatim, exactly like a template-sourced envelope.
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);
      const action = { ...baseAction, run_async: false };

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: ['signed.pdf'] })
      });

      await integrationClient.finalizeEnvelopeReview(action, {
        envelopes: [{ envelopeId: 'quik-env-1' }, { envelopeId: 'tmpl-env-2' }],
        envelopeAction: 'sign'
      });

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(body.envelopes).toEqual([
        { envelope_id: 'quik-env-1' },
        { envelope_id: 'tmpl-env-2' }
      ]);
    });
  });

  describe('sendDocusignEnvelope', () => {
    it('forwards wet_sign without requiring signers', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'wet-1' })
      });

      const result = await integrationClient.sendDocusignEnvelope({
        documents: ['doc-1'],
        wetSign: true,
        useDisclosure: true
      });

      const body = requestBody();
      expect(requestMethod()).toBe('POST');
      expect(body.wet_sign).toBe(true);
      expect(body.use_disclosure).toBe(true);
      expect(body.signers).toBeUndefined();
      expect(body.cc_recipients).toBeUndefined();
      expect(body.documents).toEqual(['doc-1']);
      expect(result).toEqual({ docusign_envelope_id: 'wet-1' });
    });

    it('forwards ccRecipients as cc_recipients in both shapes', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'env-1' })
      });

      await integrationClient.sendDocusignEnvelope({
        documents: ['doc-1'],
        ccRecipients: [
          'plain@mail.com',
          { email: 'named@mail.com', name: 'CC' },
          { email: 'scoped@mail.com', name: 'Scoped', excludedDocuments: [1] }
        ]
      });

      expect(requestBody().cc_recipients).toEqual([
        'plain@mail.com',
        { email: 'named@mail.com', name: 'CC' },
        {
          email: 'scoped@mail.com',
          name: 'Scoped',
          excluded_documents: [1]
        }
      ]);
    });

    it('rejects cc excludedPackets (sendDocusignEnvelope has no packets)', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'env-1' })
      });
      // This endpoint has no merge_groups to resolve a packet name against, so
      // excludedPackets can't take effect. Throw instead of dropping it, which
      // would fail open (the CC would get every document meant to be hidden).
      expect(() =>
        integrationClient.sendDocusignEnvelope({
          documents: ['doc-1'],
          ccRecipients: [{ email: 'a@mail.com', excludedPackets: ['Packet A'] }]
        })
      ).toThrow(/excludedPackets is only supported on generateDocuments/);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('omits cc_recipients when a rule passes null', async () => {
      // Logic rules are untyped, so `someField || null` is plausible input;
      // the backend's list field rejects null with a 400.
      const integrationClient = new IntegrationClient('test_form_key');

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'env-1' })
      });

      await integrationClient.sendDocusignEnvelope({
        documents: ['doc-1'],
        ccRecipients: null
      });

      expect('cc_recipients' in requestBody()).toBe(false);
    });

    it('forwards ignoreTemplateFieldMapping as ignore_template_field_mapping', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'env-1' })
      });

      await integrationClient.sendDocusignEnvelope({
        documents: ['doc-1'],
        fillData: { some_field_key: 'a string' },
        ignoreTemplateFieldMapping: true
      });

      const body = requestBody();
      expect(body.ignore_template_field_mapping).toBe(true);
      expect(body.fill_data).toEqual({ some_field_key: 'a string' });
    });

    it('forwards per-signer authentication as snake_case, omitting it when unset', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'env-1' })
      });

      await integrationClient.sendDocusignEnvelope({
        documents: ['doc-1'],
        signers: [
          {
            email: 'sms@mail.com',
            name: 'SMS Signer',
            authentication: { method: 'sms', phoneNumbers: ['+15555555555'] }
          },
          {
            email: 'verified@mail.com',
            name: 'Verified Signer',
            authentication: {
              method: 'identity_verification',
              workflowId: 'wf-123',
              phoneNumbers: [{ countryCode: '1', number: '5555555555' }]
            }
          },
          { email: 'plain@mail.com', name: 'Unauthenticated Signer' }
        ]
      });

      const [sms, verified, plain] = requestBody().signers;
      expect(sms.authentication).toEqual({
        method: 'sms',
        phone_numbers: ['+15555555555']
      });
      expect(verified.authentication).toEqual({
        method: 'identity_verification',
        workflow_id: 'wf-123',
        phone_numbers: [{ country_code: '1', number: '5555555555' }]
      });
      expect(plain.authentication).toBeUndefined();
    });

    it('forwards libraryDocuments verbatim, skipEsignFields included', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ docusign_envelope_id: 'lib-1' })
      });

      const libraryDocuments = {
        library: 'quik',
        groups: [
          { forms: [{ id: '44252' }], rolePrefixes: ['1own'], index: 0 }
        ],
        field_mapping: [
          { roleField: '1own.H.Email', featheryField: 'owner_email' }
        ],
        skipEsignFields: ['1own.44252.2.Sign', '*.44252.2.SignDate']
      };
      await integrationClient.sendDocusignEnvelope({ libraryDocuments });

      // The backend reads these keys as sent, so nothing here is renamed.
      expect(requestBody().library_documents).toEqual(libraryDocuments);
    });
  });

  describe('getDocusignEnvelope', () => {
    it("rejects with DocuSign's error code when the lookup fails", async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: false,
        status: 404,
        text: jest.fn().mockResolvedValue(
          JSON.stringify([
            {
              message: 'Unable to access this envelope',
              code: 'docusign_lookup_failed',
              error_code: 'ENVELOPE_DOES_NOT_EXIST'
            }
          ])
        )
      });

      await expect(
        integrationClient.getDocusignEnvelope({ envelopeId: 'env-123' })
      ).rejects.toMatchObject({
        name: 'DocusignEnvelopeError',
        message: 'Unable to access this envelope',
        status: 404,
        errorCode: 'ENVELOPE_DOES_NOT_EXIST'
      });
      expect(requestUrl()).toContain('docusign_envelope_id=env-123');
    });

    it('rejects on a proxy error page or a network failure', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: false,
        status: 502,
        text: jest.fn().mockResolvedValue('<html>Bad Gateway</html>')
      });
      await expect(
        integrationClient.getDocusignEnvelope({ envelopeId: 'env-123' })
      ).rejects.toMatchObject({
        name: 'DocusignEnvelopeError',
        message: 'HTTP 502',
        status: 502,
        errorCode: null
      });

      global.fetch.mockRejectedValue(new TypeError('Failed to fetch'));
      await expect(
        integrationClient.getDocusignEnvelope({ envelopeId: 'env-123' })
      ).rejects.toThrow('Failed to fetch');
    });
  });

  describe('updateDocusignEnvelope', () => {
    it('sends a PUT with the envelope id and status', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ status: 'sent' })
      });

      const result = await integrationClient.updateDocusignEnvelope({
        envelopeId: 'env-123',
        status: 'sent'
      });

      expect(requestUrl()).toEqual(
        expect.stringContaining('docusign/envelope/')
      );
      expect(requestMethod()).toBe('PATCH');
      expect(requestBody()).toEqual(
        expect.objectContaining({
          fuser_key: 'test_user_id',
          form_key: formKey,
          docusign_envelope_id: 'env-123',
          status: 'sent'
        })
      );
      expect(requestBody().voided_reason).toBeUndefined();
      expect(result).toEqual({ status: 'sent' });
    });

    it('includes voided_reason when voiding', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ status: 'voided' })
      });

      await integrationClient.updateDocusignEnvelope({
        envelopeId: 'env-123',
        status: 'voided',
        voidedReason: 'Customer cancelled'
      });

      expect(requestBody()).toEqual(
        expect.objectContaining({
          fuser_key: 'test_user_id',
          form_key: formKey,
          docusign_envelope_id: 'env-123',
          status: 'voided',
          voided_reason: 'Customer cancelled'
        })
      );
    });
  });

  describe('updateDocusignEnvelope (discard)', () => {
    it('discards via PATCH with status discarded', async () => {
      const formKey = 'test_form_key';
      const integrationClient = new IntegrationClient(formKey);

      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ status: 'discarded' })
      });

      const result = await integrationClient.updateDocusignEnvelope({
        envelopeId: 'env-123',
        status: 'discarded'
      });

      expect(requestUrl()).toEqual(
        expect.stringContaining('docusign/envelope/')
      );
      expect(requestMethod()).toBe('PATCH');
      expect(requestBody()).toEqual(
        expect.objectContaining({
          fuser_key: 'test_user_id',
          form_key: formKey,
          docusign_envelope_id: 'env-123',
          status: 'discarded'
        })
      );
      expect(requestBody().voided_reason).toBeUndefined();
      expect(result).toEqual({ status: 'discarded' });
    });
  });

  describe('listEgnyteFolder', () => {
    it('leaves out the parameters the caller did not pass', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({ files: [], folders: [] })
      });

      await integrationClient.listEgnyteFolder({
        path: undefined,
        count: undefined,
        offset: undefined
      });
      await integrationClient.listEgnyteFolder({
        path: 'Clients',
        count: 25,
        offset: 0
      });

      const bare = queryOf(requestUrl(0));
      expect([...bare.keys()].sort()).toEqual(['form_key', 'fuser_key']);
      const paged = queryOf(requestUrl(1));
      expect(paged.get('path')).toBe('Clients');
      expect(paged.get('count')).toBe('25');
      expect(paged.get('offset')).toBe('0');
    });
  });

  describe('getEgnyteFile', () => {
    it('refuses a call without a path instead of asking for "undefined"', async () => {
      const integrationClient = new IntegrationClient('test_form_key');

      for (const params of [undefined, {}, { path: undefined }, { path: '' }]) {
        await expect(integrationClient.getEgnyteFile(params)).rejects.toThrow(
          'getEgnyteFile needs the path of the file to download'
        );
      }
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('returns the downloaded file', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      const file = {
        name: 'Statement.pdf',
        path: 'Clients/Statement.pdf',
        content_type: 'application/pdf',
        data: 'YWJj',
        size: 3
      };
      global.fetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue(file)
      });

      const result = await integrationClient.getEgnyteFile({
        path: 'Clients/Statement.pdf'
      });

      expect(queryOf(requestUrl()).get('path')).toBe('Clients/Statement.pdf');
      expect(result).toEqual(file);
    });

    // The file is streamed inside a 200, so a transfer that dies part way
    // shows up as a body that cannot be read, not as an error status.
    it('says the download was cut short when the body does not arrive whole', async () => {
      const integrationClient = new IntegrationClient('test_form_key');

      for (const failure of [
        new SyntaxError('Unterminated string in JSON at position 262144'),
        new TypeError('network error')
      ]) {
        global.fetch.mockResolvedValue({
          ok: true,
          json: jest.fn().mockRejectedValue(failure)
        });

        await expect(
          integrationClient.getEgnyteFile({ path: 'Clients/Statement.pdf' })
        ).rejects.toThrow(
          'The Egnyte download of "Clients/Statement.pdf" was cut short before the whole file arrived. Try again.'
        );
      }
    });

    it('passes on the reason the server gives for refusing', async () => {
      const integrationClient = new IntegrationClient('test_form_key');
      global.fetch.mockResolvedValue({
        ok: false,
        status: 404,
        json: jest.fn().mockResolvedValue([
          {
            message: 'Nothing was found in Egnyte at "Clients/Gone.pdf".',
            code: 'default-error'
          }
        ])
      });

      await expect(
        integrationClient.getEgnyteFile({ path: 'Clients/Gone.pdf' })
      ).rejects.toThrow('Nothing was found in Egnyte at "Clients/Gone.pdf".');
    });
  });

  describe('uploadReviewAttachment', () => {
    const uploadedForm = () => global.fetch.mock.calls[0][1].body;
    const upload = (draft) => {
      global.fetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: jest.fn().mockResolvedValue({ envelope_id: 'att-1' })
      });
      return new IntegrationClient(
        'test_form_key',
        undefined,
        draft
      ).uploadReviewAttachment(new File(['x'], 'a.pdf'));
    };

    it('marks an upload from a builder preview', async () => {
      await upload(true);
      expect(uploadedForm().get('form_draft')).toBe('true');
    });

    it('leaves a live upload unmarked', async () => {
      await upload(false);
      expect(uploadedForm().has('form_draft')).toBe(false);
    });

    it('rejects a response that names no envelope', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({})
      });

      await expect(
        new IntegrationClient('test_form_key').uploadReviewAttachment(
          new File(['x'], 'a.pdf')
        )
      ).rejects.toThrow('Upload failed');
    });

    it('asks the filler to check their connection when the upload cannot reach the server', async () => {
      global.fetch.mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(
        new IntegrationClient('test_form_key').uploadReviewAttachment(
          new File(['x'], 'a.pdf')
        )
      ).rejects.toThrow(
        'The upload failed. Check your connection and try again.'
      );
    });
  });
  describe('removeReviewAttachment', () => {
    const removeWith = (response) => {
      global.fetch.mockResolvedValue(response);
      return new IntegrationClient('test_form_key').removeReviewAttachment(
        'att-1'
      );
    };

    it('posts the attachment to the remove endpoint', async () => {
      await removeWith({ ok: true, status: 204 });

      expect(requestUrl()).toBe(`${API_URL}document/form/attachment/remove/`);
      expect(requestBody()).toEqual({
        form_key: 'test_form_key',
        fuser_key: 'test_user_id',
        envelope_id: 'att-1'
      });
    });

    it('resolves when the backend reports the attachment already removed', async () => {
      await expect(
        removeWith({ ok: true, status: 204 })
      ).resolves.toBeUndefined();
    });

    it('rejects a 404, which means the wrong form or user', async () => {
      await expect(
        removeWith({
          ok: false,
          status: 404,
          json: jest
            .fn()
            .mockResolvedValue([
              { message: 'Not found.', code: 'default-error' }
            ])
        })
      ).rejects.toThrow(/^Not found\.$/);
    });

    it.each([
      [
        'attachment_sent',
        "This attachment was already sent and can't be removed."
      ],
      ['attachment_busy', 'This packet is being sent. Try again in a moment.']
    ])('rejects a 409 with its %s code', async (code, message) => {
      const error = await removeWith({
        ok: false,
        status: 409,
        json: jest.fn().mockResolvedValue([{ message, code }])
      }).catch((e) => e);

      expect(error.message).toBe(message);
      expect(error.code).toBe(code);
    });
  });
});
