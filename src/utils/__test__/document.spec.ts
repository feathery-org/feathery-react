import {
  containerToolbarOutcomes,
  documentSourceUploadFields,
  editorContainerId,
  fillerSigns,
  getSignUrl,
  isDocusignSignAction
} from '../document';
import { initState } from '../init';

describe('documentSourceUploadFields', () => {
  const upload = { id: 'f-up', key: 'IdUpload', type: 'file_upload' };
  const steps = {
    s1: {
      key: 'Step 1',
      servar_fields: [
        { servar: { id: 'f-name', key: 'Name', type: 'text_field' } },
        { servar: upload }
      ]
    },
    // The same field linked onto a second step is submitted once.
    s2: { key: 'Step 2', servar_fields: [{ servar: upload }] }
  };

  it('finds each referenced upload field once, with its step', () => {
    const fields = documentSourceUploadFields(
      [
        'tpl-1',
        { kind: 'quik' },
        { kind: 'file_upload', field_id: 'f-up' },
        // Not upload fields, so never submitted as files.
        { kind: 'file_upload', field_id: 'f-name' },
        { kind: 'file_upload', field_id: 'missing' }
      ],
      steps
    );
    expect(fields).toEqual([{ servar: upload, step: steps.s1 }]);
  });

  it('ignores actions without upload sources', () => {
    expect(documentSourceUploadFields(['tpl-1'], steps)).toEqual([]);
    expect(documentSourceUploadFields(undefined, steps)).toEqual([]);
  });
});

describe('editorContainerId', () => {
  it('returns the container id when the editor targets one', () => {
    expect(
      editorContainerId({
        envelope_action: 'open_in_editor',
        editor_mode: 'container-abc'
      })
    ).toBe('container-abc');
  });

  it('returns empty for an action that does not open the editor, even with a container Mode', () => {
    for (const envelopeAction of [undefined, '', 'sign', 'download', 'save'])
      expect(
        editorContainerId({
          envelope_action: envelopeAction,
          editor_mode: 'container-abc'
        })
      ).toBe('');
  });

  it('returns empty for the overlay editor', () => {
    expect(
      editorContainerId({
        envelope_action: 'open_in_editor',
        editor_mode: 'overlay'
      })
    ).toBe('');
  });

  it('returns empty when no editor is configured', () => {
    expect(
      editorContainerId({ envelope_action: 'open_in_editor', editor_mode: '' })
    ).toBe('');
    expect(editorContainerId({ envelope_action: 'open_in_editor' })).toBe('');
  });
});

describe('containerToolbarOutcomes', () => {
  // A container reads the same `editor_toolbar_actions` key the overlay does;
  // `envelope_action` is always 'open_in_editor' and carries no outcome.
  it('prefers sign over download for the single terminal button', () => {
    expect(
      containerToolbarOutcomes({
        envelope_action: 'open_in_editor',
        editor_toolbar_actions: ['download', 'sign']
      }).terminalAction
    ).toBe('sign');
  });

  it('uses download when no signing action is offered', () => {
    expect(
      containerToolbarOutcomes({ editor_toolbar_actions: ['download'] })
        .terminalAction
    ).toBe('download');
  });

  it('reports save separately from the terminal action', () => {
    expect(
      containerToolbarOutcomes({ editor_toolbar_actions: ['save', 'sign'] })
    ).toEqual({
      terminalAction: 'sign',
      offersDraft: false,
      offersDownload: false,
      savesToField: true
    });
  });

  it('offers draft beside sign for a DocuSign action', () => {
    expect(
      containerToolbarOutcomes({
        sign_method: 'docusign',
        editor_toolbar_actions: ['sign', 'draft']
      })
    ).toEqual({
      terminalAction: 'sign',
      offersDraft: true,
      offersDownload: false,
      savesToField: false
    });
  });

  it('makes draft the terminal action when sign is not offered', () => {
    expect(
      containerToolbarOutcomes({
        sign_method: 'docusign',
        editor_toolbar_actions: ['draft']
      })
    ).toEqual({
      terminalAction: 'draft',
      offersDraft: false,
      offersDownload: false,
      savesToField: false
    });
  });

  it('drops draft without DocuSign, the only backend with a draft state', () => {
    expect(
      containerToolbarOutcomes({
        sign_method: 'feathery',
        editor_toolbar_actions: ['draft']
      })
    ).toEqual({
      terminalAction: undefined,
      offersDraft: false,
      offersDownload: false,
      savesToField: false
    });
  });

  it('offers download beside a terminal sign when both are configured', () => {
    expect(
      containerToolbarOutcomes({ editor_toolbar_actions: ['sign', 'download'] })
    ).toEqual({
      terminalAction: 'sign',
      offersDraft: false,
      offersDownload: true,
      savesToField: false
    });
  });

  it('offers no terminal action when nothing is configured', () => {
    expect(containerToolbarOutcomes({})).toEqual({
      terminalAction: undefined,
      offersDraft: false,
      offersDownload: false,
      savesToField: false
    });
  });
});

describe('isDocusignSignAction', () => {
  it('returns true when the action is configured for docusign sign', () => {
    expect(isDocusignSignAction({ sign_method: 'docusign' })).toBe(true);
  });

  it('returns false when sign_method is feathery (regression)', () => {
    expect(isDocusignSignAction({ sign_method: 'feathery' })).toBe(false);
  });

  it('returns false when sign_method is absent (regression)', () => {
    expect(isDocusignSignAction({})).toBe(false);
  });

  it('returns false for an unrecognized sign_method value', () => {
    expect(isDocusignSignAction({ sign_method: 'something-else' })).toBe(false);
  });

  it('returns true when envelope_action is explicitly sign', () => {
    expect(
      isDocusignSignAction({ sign_method: 'docusign', envelope_action: 'sign' })
    ).toBe(true);
  });

  it.each(['fill', 'download', 'save'])(
    'returns false for a stale docusign sign_method on a %s action',
    (envelopeAction) => {
      expect(
        isDocusignSignAction({
          sign_method: 'docusign',
          envelope_action: envelopeAction
        })
      ).toBe(false);
    }
  );

  describe('editor flow (envelope_action is open_in_editor)', () => {
    const editorAction = {
      sign_method: 'docusign',
      envelope_action: 'open_in_editor'
    };

    // Without the acting action this answered false, so the caller sent the
    // envelope through DocuSign and then *also* opened Feathery's hosted eSign
    // page — navigating the page away outright when action.redirect was set.
    it('returns true for a Sign press in the editor', () => {
      expect(isDocusignSignAction(editorAction, 'sign')).toBe(true);
    });

    it.each(['download', 'save', 'fill'])(
      'returns false for a %s press in the editor',
      (actingAction) => {
        expect(isDocusignSignAction(editorAction, actingAction)).toBe(false);
      }
    );

    it('returns false for an editor sign press routed through feathery', () => {
      expect(
        isDocusignSignAction(
          { sign_method: 'feathery', envelope_action: 'open_in_editor' },
          'sign'
        )
      ).toBe(false);
    });

    it('falls back to envelope_action with no acting action', () => {
      // The direct (non-editor) path calls it with one argument.
      expect(isDocusignSignAction(editorAction)).toBe(false);
      expect(isDocusignSignAction({ sign_method: 'docusign' })).toBe(true);
    });
  });
});

describe('fillerSigns', () => {
  it('is true only when the filler is the sole signer or nobody is named', () => {
    expect(fillerSigns([])).toBe(true);
    expect(fillerSigns([{ filler: true }])).toBe(true);
    // Someone else may sign first, so the press can just invite them
    expect(fillerSigns([{ filler: true }, { filler: false }])).toBe(false);
  });
});

describe('getSignUrl', () => {
  let origRegion: string;
  let origSdkKey: string;
  let origUserId: string | undefined;

  beforeEach(() => {
    origRegion = initState.region;
    origSdkKey = initState.sdkKey;
    origUserId = initState.userId;
    initState.region = '';
    initState.sdkKey = 'test-sdk-key';
    initState.userId = 'user-42';
  });

  afterEach(() => {
    initState.region = origRegion;
    initState.sdkKey = origSdkKey;
    initState.userId = origUserId;
    jest.restoreAllMocks();
  });

  it('uses custom domain sign_url without redirect', () => {
    expect(
      getSignUrl('signer-uuid', undefined, 'https://docs.acme.com/to/uuid')
    ).toBe('https://docs.acme.com/to/uuid');
  });

  it('appends string redirect to custom domain sign_url', () => {
    expect(
      getSignUrl(
        'signer-uuid',
        'https://acme.com/thanks?step=done',
        'https://docs.acme.com/to/uuid'
      )
    ).toBe(
      'https://docs.acme.com/to/uuid?redirect=https%3A%2F%2Facme.com%2Fthanks%3Fstep%3Ddone'
    );
  });

  it('appends boolean redirect (current form URL + _id) to custom domain sign_url', () => {
    const result = new URL(
      getSignUrl('signer-uuid', true, 'https://docs.acme.com/to/uuid')
    );
    expect(result.origin).toBe('https://docs.acme.com');
    expect(result.pathname).toBe('/to/uuid');
    const redirectTarget = new URL(result.searchParams.get('redirect') ?? '');
    expect(redirectTarget.searchParams.get('_id')).toBe('user-42');
  });

  it('uses subdomain sign_url and preserves existing query parameters', () => {
    const withoutRedirect = getSignUrl(
      'signer-uuid',
      undefined,
      'https://acme.document.feathery.io/to/uuid?locale=en&preview=1'
    );
    expect(withoutRedirect).toBe(
      'https://acme.document.feathery.io/to/uuid?locale=en&preview=1'
    );

    const withRedirect = getSignUrl(
      'signer-uuid',
      'https://acme.com/next',
      'https://acme.document.feathery.io/to/uuid?locale=en&preview=1'
    );
    expect(withRedirect).toBe(
      'https://acme.document.feathery.io/to/uuid?locale=en&preview=1&redirect=https%3A%2F%2Facme.com%2Fnext'
    );
  });

  it('allows local http:// sign_url for local development', () => {
    expect(
      getSignUrl(
        'signer-uuid',
        'https://acme.com/done',
        'http://localhost:3002/to/uuid'
      )
    ).toBe(
      'http://localhost:3002/to/uuid?redirect=https%3A%2F%2Facme.com%2Fdone'
    );
  });

  it('falls back to document.feathery.io when sign_url is omitted across US and non-US regions', () => {
    initState.region = '';
    expect(getSignUrl('signer-us')).toBe(
      'https://document.feathery.io/to/signer-us'
    );

    initState.region = 'us';
    expect(getSignUrl('signer-us-explicit')).toBe(
      'https://document.feathery.io/to/signer-us-explicit'
    );

    initState.region = 'eu';
    expect(getSignUrl('signer-eu')).toBe(
      'https://eu.document.feathery.io/to/signer-eu'
    );

    initState.region = 'jp';
    expect(getSignUrl('signer-jp', 'https://example.jp/done')).toBe(
      'https://jp.document.feathery.io/to/signer-jp?redirect=https%3A%2F%2Fexample.jp%2Fdone'
    );
  });

  it('falls back when sign_url is empty, whitespace, non-local http, or invalid', () => {
    initState.region = 'jp';
    expect(getSignUrl('tok-1', undefined, '')).toBe(
      'https://jp.document.feathery.io/to/tok-1'
    );
    expect(getSignUrl('tok-1', undefined, '   ')).toBe(
      'https://jp.document.feathery.io/to/tok-1'
    );
    expect(getSignUrl('tok-1', undefined, null)).toBe(
      'https://jp.document.feathery.io/to/tok-1'
    );
    expect(getSignUrl('tok-1', undefined, 'http://evil.example.com/to/x')).toBe(
      'https://jp.document.feathery.io/to/tok-1'
    );
    expect(getSignUrl('tok-1', undefined, 'javascript:alert(1)')).toBe(
      'https://jp.document.feathery.io/to/tok-1'
    );
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://example.com/file',
    '/relative/path'
  ])('rejects non-http(s) redirect URL cleanly: %s', (badRedirect) => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      getSignUrl('signer-uuid', badRedirect, 'https://docs.acme.com/to/uuid')
    ).toBe('https://docs.acme.com/to/uuid');
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Invalid redirect URL')
    );
  });
});
