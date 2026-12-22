// integrationClient.ts imports API_URL/STATIC_URL from '.' (index.ts) at its
// own top level, while index.ts's FeatheryClient class extends
// IntegrationClient - a direct two-file cycle only resolvable by entering
// through index.ts, so this test imports FeatheryClient (which inherits every
// method below) rather than IntegrationClient directly. Matches the mocking
// convention already used in src/utils/__test__/featheryClient.spec.ts for
// the same class, which also mocks '../init' since init.ts separately
// instantiates FeatheryClient eagerly at module load.
import FeatheryClient from '../index';
import { initInfo } from '../../init';
import { packetTabs } from '../../../elements/components/DocumentEditor/documentPacket';
import { ConnectionLockedError } from '../../../integrations/connectAccount/errors';

jest.mock('../../init', () => ({
  initInfo: jest.fn(),
  initFormsPromise: Promise.resolve(),
  initState: { formSessions: {} },
  fieldValues: {},
  filePathMap: {}
}));

describe('IntegrationClient account connect', () => {
  const okResponse = (payload: any) => ({
    status: 200,
    json: () => Promise.resolve(payload)
  });

  beforeEach(() => {
    (initInfo as jest.Mock).mockReturnValue({
      sdkKey: 'sdkKey',
      userId: 'userId'
    });
  });

  it('starts a connection with provider and parent origin', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest
      .fn()
      .mockResolvedValue(okResponse({ state: 's', authorization_url: 'u' }));

    const result = await client.startAccountConnect(
      'box',
      'https://forms.test'
    );

    expect(result.state).toBe('s');
    const [url, , parseResponse] = client._fetch.mock.calls[0];
    expect(url).toContain('account-connect/start/');
    expect(url).toContain('provider=box');
    // parseResponse must be false so a non-2xx status reaches our own
    // response.status/parseAPIError handling instead of apiFetch's
    // checkResponseSuccess throwing/swallowing first.
    expect(parseResponse).toBe(false);
  });

  it('throws the parsed API error when start fails', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest.fn().mockResolvedValue({
      status: 400,
      json: () => Promise.resolve({ detail: 'not configured' })
    });

    await expect(
      client.startAccountConnect('box', 'https://forms.test')
    ).rejects.toThrow();
  });

  it('reports pending when the status request returns nothing', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest.fn().mockResolvedValue(undefined);

    await expect(client.getAccountConnectStatus('s')).resolves.toEqual({
      status: 'pending'
    });
    expect(client._fetch.mock.calls[0][2]).toBe(false);
  });

  it('posts a selection when saving config', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest
      .fn()
      .mockResolvedValue(okResponse({ config: {}, values: {} }));

    await client.saveAccountConfig('box', { folder_id: '42' });

    const [url, options, parseResponse] = client._fetch.mock.calls[0];
    expect(url).toContain('account-connect/config/');
    expect(JSON.parse(options.body).selection).toEqual({ folder_id: '42' });
    // Shared by browseAccountResources and saveAccountConfig via
    // _accountConnectPost - must be false, see startAccountConnect test above.
    expect(parseResponse).toBe(false);
  });

  it('passes a create name through browse', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest.fn().mockResolvedValue(okResponse({ folders: [] }));

    await client.browseAccountResources('box', '0', { create: 'New Folder' });

    const [url, options] = client._fetch.mock.calls[0];
    expect(url).toContain('account-connect/browse/');
    expect(JSON.parse(options.body).create).toBe('New Folder');
  });

  it('lists saved credentials for this submission with a plain GET', async () => {
    const client = new FeatheryClient('form-key') as any;
    const credentials = [
      { id: 'credential-1', account_email: 'advisor@example.com' }
    ];
    client._fetch = jest.fn().mockResolvedValue(okResponse({ credentials }));
    await expect(client.listAccountCredentials('box')).resolves.toEqual({
      credentials
    });
    const [url, options, parseResponse] = client._fetch.mock.calls[0];
    expect(url).toContain('account-connect/credentials/');
    expect(url).toContain('form_key=form-key');
    expect(url).toContain('provider=box');
    // The submission key lets the server report whether its current
    // connection is the caller's own (attached.owner) or another user's.
    expect(url).toContain('fuser_key=');
    expect(options).toBeUndefined();
    expect(parseResponse).toBe(false);
  });

  it.each([401, 403])(
    'treats %s as saved credentials being unavailable',
    async (status) => {
      const client = new FeatheryClient('form-key') as any;
      client._fetch = jest.fn().mockResolvedValue({ status });
      await expect(client.listAccountCredentials('box')).resolves.toBeNull();
    }
  );

  it('reports unexpected credential-list failures', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest.fn().mockResolvedValue({
      status: 500,
      json: async () => ({ detail: 'Failed to load accounts' })
    });
    await expect(client.listAccountCredentials('box')).rejects.toThrow();
  });

  it('explicitly attaches the selected credential to the submission', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest
      .fn()
      .mockResolvedValue(okResponse({ needs_config: true, values: {} }));
    await client.selectAccountCredential('box', 'credential-1');
    const [url, options, parseResponse] = client._fetch.mock.calls[0];
    expect(url).toContain('account-connect/select/');
    expect(JSON.parse(options.body)).toEqual({
      form_key: 'form-key',
      fuser_key: 'userId',
      provider: 'box',
      credential_id: 'credential-1'
    });
    expect(parseResponse).toBe(false);
  });
  it.each([undefined, false, true])(
    'only requests saving a new Box account after opt-in (%s)',
    async (saveCredential) => {
      const client = new FeatheryClient('form-key') as any;
      client._fetch = jest.fn().mockResolvedValue(okResponse({ state: 's' }));
      await client.startAccountConnect(
        'box',
        'https://forms.test',
        saveCredential
      );
      const [url] = client._fetch.mock.calls[0];
      expect(new URL(url).searchParams.get('save_credential')).toBe(
        saveCredential ? 'true' : null
      );
    }
  );

  it.each([401, 403])(
    'shows the provider name when authorization is required (%s)',
    async (status) => {
      const client = new FeatheryClient('form-key') as any;
      client._fetch = jest.fn().mockResolvedValue({ status });
      await expect(
        client.startAccountConnect('charles-schwab', 'https://forms.test')
      ).rejects.toThrow(
        'Please sign in to connect or manage your Charles Schwab account.'
      );
    }
  );

  it.each([
    'This connection was set up by another user. Only they can change it.',
    undefined
  ])('shows why a locked connection cannot change (%s)', async (message) => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest.fn().mockResolvedValue({
      status: 403,
      json: async () => [{ message, code: 'connection_locked' }]
    });
    const started = client.startAccountConnect(
      'docusign',
      'https://forms.test'
    );
    await expect(started).rejects.toThrow(
      'This connection was set up by another user.'
    );
    await expect(started).rejects.toBeInstanceOf(ConnectionLockedError);
  });
});

describe('IntegrationClient panel_draft forwarding for workflow document overrides', () => {
  beforeEach(() => {
    (initInfo as jest.Mock).mockReturnValue({
      sdkKey: 'sdkKey',
      userId: 'userId'
    });
  });

  it('forwards panel_draft=true on generateEnvelopes, generateDocuments, getCurrentEnvelope, and finalizeEnvelope in draft preview', async () => {
    const client = new FeatheryClient('form-key', false, true) as any;
    client._fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ files: ['https://example.test/doc.pdf'] })
    });

    await client.generateEnvelopes({
      documents: ['doc-orig'],
      envelope_action: 'fill'
    });
    const [genUrl, genOpts] = client._fetch.mock.calls[0];
    expect(genUrl).toContain('document/form/generate/');
    expect(JSON.parse(genOpts.body)).toMatchObject({
      form_key: 'form-key',
      documents: ['doc-orig'],
      panel_draft: true
    });

    client._fetch.mockClear();
    await client.generateDocuments({ documentIds: ['doc-orig'] });
    const [ruleGenUrl, ruleGenOpts] = client._fetch.mock.calls[0];
    expect(ruleGenUrl).toContain('document/form/generate/');
    expect(JSON.parse(ruleGenOpts.body)).toMatchObject({
      form_key: 'form-key',
      documents: ['doc-orig'],
      panel_draft: true
    });

    client._fetch.mockClear();
    await client.getCurrentEnvelope('doc-orig');
    const [curUrl] = client._fetch.mock.calls[0];
    expect(curUrl).toContain('document/current-envelope/');
    expect(curUrl).toContain('panel_draft=true');

    client._fetch.mockClear();
    await client.finalizeEnvelope('env-1', [
      { document_id: 'doc-orig', email: 'a@b.com' }
    ]);
    const [finUrl, finOpts] = client._fetch.mock.calls[0];
    expect(finUrl).toContain('document/envelope/env-1/finalize/');
    expect(JSON.parse(finOpts.body)).toMatchObject({
      panel_draft: true
    });

    client._fetch.mockClear();
    await client.sendDocusignEnvelope({ documents: ['doc-orig'] } as any);
    const [dsUrl, dsOpts] = client._fetch.mock.calls[0];
    expect(dsUrl).toContain('docusign/envelope/');
    expect(JSON.parse(dsOpts.body)).toMatchObject({
      form_key: 'form-key',
      panel_draft: true
    });
  });

  it('omits panel_draft when not in draft preview', async () => {
    const client = new FeatheryClient('form-key', false, false) as any;
    client._fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: 'env-1' })
    });

    await client.getCurrentEnvelope('doc-orig');
    expect(client._fetch.mock.calls[0][0]).not.toContain('panel_draft');

    client._fetch.mockClear();
    await client.finalizeEnvelope('env-1', []);
    expect(JSON.parse(client._fetch.mock.calls[0][1].body)).not.toHaveProperty(
      'panel_draft'
    );

    client._fetch.mockClear();
    await client.sendDocusignEnvelope({ documents: ['doc-orig'] } as any);
    expect(JSON.parse(client._fetch.mock.calls[0][1].body)).not.toHaveProperty(
      'panel_draft'
    );
  });

  it('packetTabs prefers source_document so editor signer filtering matches configured actions', () => {
    const tabs = packetTabs({
      envelopes: [
        {
          id: 'env-1',
          file: 'https://example.test/copy.docx',
          document: 'doc-copy',
          source_document: 'doc-orig',
          type: 'docx',
          signed: false,
          key: 'LPOA (Copy).docx'
        }
      ]
    });
    expect(tabs[0].documentId).toBe('doc-orig');
  });
});
