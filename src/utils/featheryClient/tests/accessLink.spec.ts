// Enters through index.ts for the same reason integrationClient.spec.ts does:
// the two files form an import cycle, and '../../init' is mocked because it
// instantiates FeatheryClient eagerly at module load.
import FeatheryClient, {
  API_URL,
  CDN_URL,
  updateRegionApiUrls
} from '../index';
import { initInfo, initState } from '../../init';
import { featheryDoc, featheryWindow } from '../../browser';
import { linkHeadersForUrl } from '../../accessLinkRequest';
import { getStoredLinkCredentials, retainLinkToken } from '../../accessLink';
import { apiFetch, FormAuthenticationError } from '@feathery/client-utils';

// _fetch is what attaches the link header, so these tests run the real wrapper
// and watch the request it hands to apiFetch. Everything else in client-utils
// stays real - index.ts calls setEnvironment at module load, and the API and
// CDN hosts it derives from that are what the CDN exclusion turns on.
jest.mock('@feathery/client-utils', () => ({
  ...jest.requireActual('@feathery/client-utils'),
  apiFetch: jest.fn()
}));

jest.mock('../../init', () => ({
  initInfo: jest.fn(),
  initFormsPromise: Promise.resolve(),
  initState: {
    formSessions: {},
    fieldValuesInitialized: false,
    linkToken: '',
    linkSecret: '',
    // Read by the blocked-form handler a rejected link goes through
    remountCallbacks: {}
  },
  fieldValues: {},
  filePathMap: {},
  registerKnownFieldKeys: jest.fn(),
  registerTextVariableFields: jest.fn(),
  normalizeKnownAsciiValues: jest.fn((values) => values),
  findSelectionServars: jest.fn(() => new Map()),
  setFieldValues: jest.fn(),
  markStepCompleted: jest.fn(),
  fileDeduplicationCount: {},
  fileRetryStatus: {}
}));

// Where this device keeps the token of the form under test once the server has
// accepted it, and where the secret and the submission for that token live.
const TOKEN_KEY = 'feathery-link-token-form-key';
const SECRET_KEY = (token: string) => `feathery-link-${token}`;
const USER_KEY = (token: string) => `feathery-link-user-${token}`;

const sessionInfo = (overrides: Record<string, any> = {}) => ({
  sdkKey: 'sdkKey',
  userId: 'userId',
  collaboratorId: '',
  collaboratorReview: '',
  overrideUserId: false,
  formSessions: {},
  formSchemas: {},
  fieldValuesInitialized: false,
  ...overrides
});

// A session that carries form data, i.e. one the link gate let through.
const loadedSession = (overrides: Record<string, any> = {}) => ({
  new_user_id: 'fuser',
  integrations: {},
  servars: [],
  field_values: {},
  file_values: {},
  ...overrides
});

// The same, with the backend's word that a link is what resolved the
// submission. Its absence means the request's token opened nothing here.
const linkResolvedSession = (overrides: Record<string, any> = {}) =>
  loadedSession({ link: { resolved: true }, ...overrides });

const jsonResponse = (payload: any) => ({
  status: 200,
  json: () => Promise.resolve(payload)
});

const clientReturning = (payload: any) => {
  (apiFetch as jest.Mock).mockResolvedValue(jsonResponse(payload));
  return new FeatheryClient('form-key') as any;
};

// Answers each request with the next payload, repeating the last one
const clientAnswering = (...payloads: any[]) => {
  const answers = [...payloads];
  (apiFetch as jest.Mock).mockImplementation(() =>
    Promise.resolve(
      jsonResponse(answers.length > 1 ? answers.shift() : answers[0])
    )
  );
  return new FeatheryClient('form-key') as any;
};

// A 403 with a message, which is the only way the backend ever tells the client
// why a link failed. _fetch turns it into the blocked form state.
const clientRejecting = (message: string) => {
  (apiFetch as jest.Mock).mockRejectedValue(
    new FormAuthenticationError(message)
  );
  return new FeatheryClient('form-key') as any;
};

// The link lives on initState rather than a captured value because _fetch reads
// it per request, which is how a secret adopted mid-session reaches the
// requests that follow the redeem.
const openedWithLink = (token: string, deviceSecret = '') => {
  initState.linkToken = token;
  initState.linkSecret = deviceSecret;
};

const openPageAt = (search: string, hash = '') =>
  featheryWindow().history.replaceState({}, '', `/to/form${search}${hash}`);

const pageQuery = () => featheryWindow().location.search;
const pageHash = () => featheryWindow().location.hash;

const storedToken = () => featheryWindow().localStorage.getItem(TOKEN_KEY);

const requestOptions = (callIndex = 0) =>
  (apiFetch as jest.Mock).mock.calls[callIndex][2];

const requestHeaders = (callIndex = 0) => requestOptions(callIndex).headers;

const requestParams = (callIndex = 0) =>
  new URL((apiFetch as jest.Mock).mock.calls[callIndex][1]).searchParams;

beforeEach(() => {
  jest.clearAllMocks();
  initState.formSessions = {};
  initState.fieldValuesInitialized = false;
  initState.authenticationError = undefined;
  initState.collaboratorId = '';
  openedWithLink('');
  (initInfo as jest.Mock).mockReturnValue(sessionInfo());

  // A page load starts with empty stores and a fresh url; jsdom carries both
  // across the cases in a file, so each one resets them itself.
  featheryWindow().localStorage.clear();
  featheryDoc().cookie = `${TOKEN_KEY}=; max-age=0; path=/;`;
  openPageAt('');
});

describe('the access link header on every API request', () => {
  it('sends the bare token when this device has not redeemed yet', async () => {
    openedWithLink('tok');
    const client = clientReturning({});

    await client.updateUserId('new-fuser');

    expect(requestHeaders()['X-Feathery-Link']).toBe('tok');
  });

  it('sends the device secret alongside the token once redeemed, keeping the headers the call made', async () => {
    openedWithLink('tok', 'secret');
    const client = clientReturning({});

    await client.updateUserId('new-fuser');

    expect(requestHeaders()).toEqual({
      'X-Feathery-Link': 'tok.secret',
      'Content-Type': 'application/json'
    });
  });

  it('picks up a secret adopted after an earlier request went out', async () => {
    openedWithLink('tok');
    const client = clientReturning({});

    await client.updateUserId('new-fuser');
    openedWithLink('tok', 'secret');
    await client.updateUserId('new-fuser');

    expect(requestHeaders(0)['X-Feathery-Link']).toBe('tok');
    expect(requestHeaders(1)['X-Feathery-Link']).toBe('tok.secret');
  });

  it('adds no header for a form opened without a link', async () => {
    const client = clientReturning({});

    await client.updateUserId('new-fuser');

    expect(requestHeaders()).toEqual({ 'Content-Type': 'application/json' });
  });
});

describe('fetchSession with an access link', () => {
  it('sends the bare token when this device has not redeemed yet', async () => {
    openedWithLink('tok');
    const client = clientReturning({ link: { confirm: true } });

    await client.fetchSession();

    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok' });
  });

  it('sends the device secret alongside the token once redeemed', async () => {
    openedWithLink('tok', 'secret');
    const client = clientReturning(linkResolvedSession());

    const [session] = await client.fetchSession();

    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
    // The redeemed link opens the submission, so form data comes back with it
    expect(session).toMatchObject({ new_user_id: 'fuser' });
    expect(initState.formSessions['form-key']).toBeDefined();
  });

  it('sends no link header on an ordinary session', async () => {
    const client = clientReturning({ link: { required: true } });

    await client.fetchSession();

    expect(requestHeaders()).toBeUndefined();
  });

  it('returns the confirm flag and no form data', async () => {
    openedWithLink('tok');
    const client = clientReturning({ link: { confirm: true } });

    const [session] = await client.fetchSession();

    expect(session).toEqual({ link: { confirm: true } });
    expect(initState.formSessions).toEqual({});
  });

  it('leaves field values unloaded so the fetch after redeeming asks again', async () => {
    // A session that already skipped values still has to ask for them again:
    // the redeemed link opens a different submission than this request saw.
    openedWithLink('tok');
    (initInfo as jest.Mock).mockReturnValue(
      sessionInfo({ fieldValuesInitialized: true })
    );
    const client = clientReturning({ link: { confirm: true } });

    await client.fetchSession();

    expect(initState.fieldValuesInitialized).toBe(false);
  });

  it('returns the required flag when the form only opens from a link', async () => {
    const client = clientReturning({ link: { required: true } });

    const [session] = await client.fetchSession();

    expect(session).toEqual({ link: { required: true } });
  });

  it('leaves the values flag alone when the form only opens from a link', async () => {
    // `required` is terminal for this form - there is no link to redeem and no
    // fetch follows - so the reset the confirm branch needs has nothing left to
    // protect here
    const client = clientReturning({ link: { required: true } });

    await client.fetchSession();

    expect(initState.fieldValuesInitialized).toBe(true);
  });
});

describe('taking the token out of the address bar', () => {
  it('keeps it per form and strips it once the link resolves the session', async () => {
    openPageAt('?_lt=tok&utm_source=email', '#step-2');
    openedWithLink('tok');
    const client = clientReturning(linkResolvedSession());

    await client.fetchSession();

    expect(storedToken()).toBe('tok');
    // Everything the page was opened with other than the credential survives
    expect(pageQuery()).toBe('?utm_source=email');
    expect(pageHash()).toBe('#step-2');
  });

  it('remembers the submission the link opened under that token', async () => {
    openPageAt('?_lt=tok');
    openedWithLink('tok');
    const client = clientReturning(
      linkResolvedSession({ new_user_id: 'fuser' })
    );

    await client.fetchSession();

    expect(featheryWindow().localStorage.getItem(USER_KEY('tok'))).toBe(
      'fuser'
    );
  });

  it('keeps nothing when the server resolved the session without the link', async () => {
    // A token minted for another form is ignored rather than refused, and the
    // session comes back for the tracked user. Keeping it here would send
    // another form's credential on every later visit to this one.
    openPageAt('?_lt=other-form-token');
    openedWithLink('other-form-token');
    const client = clientReturning(loadedSession());

    await client.fetchSession();

    expect(storedToken()).toBeNull();
    expect(pageQuery()).toBe('?_lt=other-form-token');
  });

  it('strips it once a single-use link asks for confirmation', async () => {
    // The confirm answer proves the token is this form's, which is all the
    // address bar was still holding it for
    openPageAt('?_lt=tok');
    openedWithLink('tok');
    const client = clientReturning({ link: { confirm: true } });

    await client.fetchSession();

    expect(storedToken()).toBe('tok');
    expect(pageQuery()).toBe('');
  });

  it('strips a token the host page passed explicitly', async () => {
    // Hosted forms read `_lt` themselves and hand it to init, so the param is
    // still on display even though the SDK never read it
    openPageAt('?_lt=from-url');
    openedWithLink('from-host');
    const client = clientReturning(linkResolvedSession());

    await client.fetchSession();

    expect(storedToken()).toBe('from-host');
    expect(pageQuery()).toBe('');
  });

  it('leaves it alone when the form only opens from a link', async () => {
    // `required` means no usable link was presented, so there is nothing to
    // keep and the url stays as the user found it
    openPageAt('?_lt=tok');
    openedWithLink('tok');
    const client = clientReturning({ link: { required: true } });

    await client.fetchSession();

    expect(storedToken()).toBeNull();
    expect(pageQuery()).toBe('?_lt=tok');
  });

  it('leaves it alone when the link is rejected', async () => {
    // The token has to stay put for a retry elsewhere, and for the login round
    // trip, which rebuilds its redirect out of the url
    openPageAt('?_lt=tok');
    openedWithLink('tok');
    const client = clientRejecting('This link has expired.');

    await client.fetchSession();

    expect(storedToken()).toBeNull();
    expect(pageQuery()).toBe('?_lt=tok');
  });
});

describe('resuming a link session from a plain url', () => {
  it('reopens the form with the token and secret this device kept', async () => {
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    featheryWindow().localStorage.setItem(SECRET_KEY('tok'), 'secret');
    const client = clientReturning(linkResolvedSession());

    await client.fetchSession();

    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
    expect(initState.linkToken).toBe('tok');
    expect(initState.linkSecret).toBe('secret');
  });

  it('leaves a token the page was opened with in place', async () => {
    // The url (or the init option) is the newer credential of the two
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'stored');
    openedWithLink('from-url');
    const client = clientReturning(linkResolvedSession());

    await client.fetchSession();

    expect(requestHeaders()['X-Feathery-Link']).toBe('from-url');
  });

  it('forgets the token once the session says the link is spent', async () => {
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    featheryWindow().localStorage.setItem(SECRET_KEY('tok'), 'secret');
    openedWithLink('tok', 'secret');
    const client = clientRejecting(
      'This link has already been used on another device.'
    );

    await client.fetchSession();

    // Without this the device would replay a dead token forever and never see
    // anything but the error page
    expect(storedToken()).toBeNull();
    expect(featheryWindow().localStorage.getItem(SECRET_KEY('tok'))).toBeNull();
    // The in-memory pair goes too, or the assistant's own fetches keep sending
    // the dead credential for the rest of this visit
    expect(initState.linkToken).toBe('');
    expect(initState.linkSecret).toBe('');
  });

  it('forgets only the token it sent, not a newer one the form kept', async () => {
    // A revoked link reopened from an earlier email: the url token is sent
    // and rejected, and the re-issued link this device redeemed must survive
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'new');
    featheryWindow().localStorage.setItem(SECRET_KEY('new'), 'new-secret');
    openedWithLink('old');
    const client = clientRejecting('This link is not valid.');

    await client.fetchSession();

    expect(storedToken()).toBe('new');
    expect(featheryWindow().localStorage.getItem(SECRET_KEY('new'))).toBe(
      'new-secret'
    );
    expect(initState.linkToken).toBe('');
  });

  it('forgets nothing when another form had already blocked the page', async () => {
    // `_fetch` sends nothing once the page is blocked, and the error it leaves
    // behind belongs to whichever form hit it first
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    featheryWindow().localStorage.setItem(SECRET_KEY('tok'), 'secret');
    initState.authenticationError = 'This link has expired.';
    const client = clientReturning(linkResolvedSession());

    await client.fetchSession();

    expect(apiFetch).not.toHaveBeenCalled();
    expect(storedToken()).toBe('tok');
    expect(featheryWindow().localStorage.getItem(SECRET_KEY('tok'))).toBe(
      'secret'
    );
  });

  it('loads the kept token for a form whose session is already loaded', async () => {
    // submitAuthInfo can stand a session up before the form mounts, and the
    // writes that follow still need the link
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    featheryWindow().localStorage.setItem(SECRET_KEY('tok'), 'secret');
    initState.formSessions = { 'form-key': { form_completed: true } };
    (initInfo as jest.Mock).mockReturnValue(
      sessionInfo({ formSessions: initState.formSessions })
    );
    const client = clientReturning(linkResolvedSession());

    const [session] = await client.fetchSession();

    expect(apiFetch).not.toHaveBeenCalled();
    expect(session).toEqual({ form_completed: true });
    expect(initState.linkToken).toBe('tok');
    expect(initState.linkSecret).toBe('secret');
  });

  it('keeps the token when the 403 was about something else', async () => {
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    openedWithLink('tok', 'secret');
    const client = clientRejecting('Please log in to continue.');

    await client.fetchSession();

    expect(storedToken()).toBe('tok');
    expect(initState.linkToken).toBe('tok');
    expect(initState.linkSecret).toBe('secret');
  });
});

describe('resuming a link session on a page that names a submission', () => {
  // A hosted `?_id=` link reaches the SDK as an explicit user id. Session state
  // is read live, as initInfo reads it, so a later request sees what an
  // earlier one left behind.
  const namingSubmission = (
    userId: string,
    overrides: Record<string, any> = {}
  ) =>
    (initInfo as jest.Mock).mockImplementation(() =>
      sessionInfo({
        userId,
        overrideUserId: true,
        formSessions: initState.formSessions,
        fieldValuesInitialized: initState.fieldValuesInitialized,
        ...overrides
      })
    );

  const keepLinkTo = (userId?: string) => {
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    featheryWindow().localStorage.setItem(SECRET_KEY('tok'), 'secret');
    if (userId) featheryWindow().localStorage.setItem(USER_KEY('tok'), userId);
  };

  const recordedUserId = () =>
    featheryWindow().localStorage.getItem(USER_KEY('tok'));

  // What any later request on the page would carry
  const laterRequestHeaders = () => linkHeadersForUrl(`${API_URL}fuser/poll/`);

  // Answers as the backend does: the kept link opens its own submission
  // whatever the page names, without it the page's id is what opens, and a
  // `no_data` answer names no submission
  const answerByLink = (linkOpens: string, pageOpens: string) => {
    (apiFetch as jest.Mock).mockImplementation((_sdkKey, url, options) => {
      const session: Record<string, any> = options?.headers?.['X-Feathery-Link']
        ? linkResolvedSession({ new_user_id: linkOpens })
        : loadedSession({ new_user_id: pageOpens });
      if (new URL(url).searchParams.has('no_data')) delete session.new_user_id;
      return Promise.resolve(jsonResponse(session));
    });
    return new FeatheryClient('form-key') as any;
  };

  // Records each token put into the page's link, the one every request reads
  const watchPageToken = () => {
    const adopted: string[] = [];
    let token = initState.linkToken;
    Object.defineProperty(initState, 'linkToken', {
      configurable: true,
      enumerable: true,
      get: () => token,
      set: (value) => {
        if (value) adopted.push(value);
        token = value;
      }
    });
    return adopted;
  };

  afterEach(() => {
    Object.defineProperty(initState, 'linkToken', {
      value: initState.linkToken,
      writable: true,
      configurable: true,
      enumerable: true
    });
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('opens the submission the page names, not the one the kept link opened', async () => {
    keepLinkTo('fuser-a');
    namingSubmission('fuser-b');
    const client = clientReturning(loadedSession({ new_user_id: 'fuser-b' }));

    await client.fetchSession();

    expect(requestParams().get('fuser_key')).toBe('fuser-b');
    expect(requestHeaders()).toBeUndefined();
    expect(laterRequestHeaders()).toBeUndefined();
    // Still kept, so a later plain visit resumes the link
    expect(storedToken()).toBe('tok');
    const { localStorage } = featheryWindow();
    expect(localStorage.getItem(SECRET_KEY('tok'))).toBe('secret');
    expect(recordedUserId()).toBe('fuser-a');
  });

  it('resumes the link when the page names the submission it opened', async () => {
    keepLinkTo('fuser-a');
    namingSubmission('fuser-a');
    const client = clientReturning(
      linkResolvedSession({ new_user_id: 'fuser-a' })
    );

    await client.fetchSession();

    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
  });

  it('resumes the link on a plain visit, whatever id the cookie tracks', async () => {
    keepLinkTo('fuser-a');
    const client = clientReturning(
      linkResolvedSession({ new_user_id: 'fuser-a' })
    );

    await client.fetchSession();

    expect(requestParams().get('fuser_key')).toBe('userId');
    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
  });

  it('opens the named submission through an unrecorded token that leads to it', async () => {
    keepLinkTo();
    namingSubmission('fuser-a');
    const client = clientAnswering(
      linkResolvedSession({ new_user_id: 'fuser-a' })
    );

    const [session] = await client.fetchSession();

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
    expect(session.new_user_id).toBe('fuser-a');
    expect(recordedUserId()).toBe('fuser-a');
    // Shown to open the named submission, so the page's requests carry it now
    expect(laterRequestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
  });

  it('lets no other request carry an unrecorded token while its check is out', async () => {
    keepLinkTo();
    namingSubmission('fuser-a');
    let answer: (response: any) => void = () => {};
    (apiFetch as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    const client = new FeatheryClient('form-key') as any;

    const sessionLoaded = client.fetchSession();
    await settle();

    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
    expect(laterRequestHeaders()).toBeUndefined();
    expect(initState.linkToken).toBe('');
    answer(jsonResponse(linkResolvedSession({ new_user_id: 'fuser-a' })));
    await sessionLoaded;
  });

  it('gives two sessions asked for together the named submission, not the link one', async () => {
    keepLinkTo();
    namingSubmission('fuser-b');
    const client = answerByLink('fuser-a', 'fuser-b');

    const [[first], [second]] = await Promise.all([
      client.fetchSession(),
      client.fetchSession()
    ]);

    expect(first.new_user_id).toBe('fuser-b');
    // The later one asks again with no_data, whose answer names no submission
    expect(second.link).toBeUndefined();
    expect(initState.linkToken).toBe('');
  });

  it('adopts an unrecorded token once when two sessions asked for together find it opens the named one', async () => {
    keepLinkTo();
    namingSubmission('fuser-a');
    const adopted = watchPageToken();
    const client = answerByLink('fuser-a', 'fuser-a');

    const [[first], [second]] = await Promise.all([
      client.fetchSession(),
      client.fetchSession()
    ]);

    expect(first.new_user_id).toBe('fuser-a');
    expect(second.new_user_id).toBe('fuser-a');
    expect(adopted).toEqual(['tok']);
    expect(initState.linkSecret).toBe('secret');
    expect(recordedUserId()).toBe('fuser-a');
  });

  it('asks again without loading values when another form already loaded them', async () => {
    initState.fieldValuesInitialized = true;
    keepLinkTo();
    namingSubmission('fuser-b');
    const client = answerByLink('fuser-a', 'fuser-b');

    await client.fetchSession();

    expect(requestParams(0).has('no_data')).toBe(false);
    expect(requestParams(1).get('no_data')).toBe('true');
    expect(initState.fieldValuesInitialized).toBe(true);
  });

  it('opens the named submission through an unrecorded token after values were loaded', async () => {
    initState.fieldValuesInitialized = true;
    initState.userId = 'page-user';
    keepLinkTo();
    namingSubmission('fuser-a');
    const client = answerByLink('fuser-a', 'fuser-b');

    await client.fetchSession();

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(requestParams(0).has('no_data')).toBe(false);
    expect(laterRequestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
    // The page's flag still keeps the answer's user and values off the page
    expect(initState.userId).toBe('page-user');
  });

  it('records a checked token under this form while another form holds the page link', async () => {
    keepLinkTo();
    namingSubmission('fuser-a');
    let answer: (response: any) => void = () => {};
    (apiFetch as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    const client = new FeatheryClient('form-key') as any;

    const sessionLoaded = client.fetchSession();
    await settle();
    openedWithLink('other', 'other-secret');
    answer(jsonResponse(linkResolvedSession({ new_user_id: 'fuser-a' })));
    await sessionLoaded;

    expect(storedToken()).toBe('tok');
    expect(recordedUserId()).toBe('fuser-a');
    expect(initState.linkToken).toBe('other');
  });

  it('forgets an unrecorded token its check finds dead', async () => {
    keepLinkTo();
    namingSubmission('fuser-b');
    const client = clientRejecting('This link has expired.');

    await client.fetchSession();

    expect(requestHeaders()).toEqual({ 'X-Feathery-Link': 'tok.secret' });
    expect(storedToken()).toBeNull();
    expect(featheryWindow().localStorage.getItem(SECRET_KEY('tok'))).toBeNull();
  });

  it('asks again without an unrecorded token whose check gets a collaborator answer', async () => {
    // That answer names no submission, so it cannot show the token opens the
    // named one
    keepLinkTo();
    namingSubmission('fuser-a');
    const client = clientAnswering(
      { collaborator: { completed: true } },
      { link: { required: true } }
    );

    const [session] = await client.fetchSession();

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(requestHeaders(1)).toBeUndefined();
    expect(session).toEqual({ link: { required: true } });
  });

  it('neither loads nor checks an unrecorded token for a session already loaded', async () => {
    keepLinkTo();
    initState.formSessions = { 'form-key': { form_completed: true } };
    namingSubmission('fuser-b');
    const client = clientReturning(loadedSession());

    const [session] = await client.fetchSession();

    expect(apiFetch).not.toHaveBeenCalled();
    expect(session).toEqual({ form_completed: true });
    expect(initState.linkToken).toBe('');
  });

  it('checks an unrecorded token alongside the collaborator the page acts as', async () => {
    // A re-sent invite: `?_cid=<own role>&_id=<the link's submission>`
    keepLinkTo();
    initState.collaboratorId = 'collab';
    namingSubmission('fuser-a', { collaboratorId: 'collab' });
    const client = clientReturning(
      linkResolvedSession({ new_user_id: 'fuser-a' })
    );

    await client.fetchSession();

    expect(requestHeaders()).toEqual({
      'X-Feathery-Link': 'tok.secret',
      'X-Feathery-Collaborator': 'collab'
    });
  });

  it('drops an unrecorded token that opens another submission and asks again without it', async () => {
    keepLinkTo();
    namingSubmission('fuser-b');
    const client = clientAnswering(
      linkResolvedSession({ new_user_id: 'fuser-a' }),
      loadedSession({ new_user_id: 'fuser-b' })
    );

    const [session] = await client.fetchSession();

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(requestHeaders(0)).toEqual({ 'X-Feathery-Link': 'tok.secret' });
    expect(requestHeaders(1)).toBeUndefined();
    expect(requestParams(0).get('fuser_key')).toBe('fuser-b');
    expect(requestParams(1).get('fuser_key')).toBe('fuser-b');
    // The discarded answer does not count as the one that loaded the values
    expect(requestParams(1).has('no_data')).toBe(false);
    expect(session.new_user_id).toBe('fuser-b');
    // Recorded, so the next visit naming another submission skips it outright
    expect(recordedUserId()).toBe('fuser-a');
    expect(storedToken()).toBe('tok');
    expect(featheryWindow().localStorage.getItem(SECRET_KEY('tok'))).toBe(
      'secret'
    );
    expect(initState.linkToken).toBe('');
    expect(initState.linkSecret).toBe('');
    expect(laterRequestHeaders()).toBeUndefined();
  });

  it('opens the named submission rather than the Continue screen of an unrecorded token', async () => {
    keepLinkTo();
    namingSubmission('fuser-b');
    const client = clientAnswering(
      { link: { confirm: true } },
      loadedSession({ new_user_id: 'fuser-b' })
    );

    const [session] = await client.fetchSession();

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(requestHeaders(1)).toBeUndefined();
    expect(session.link).toBeUndefined();
    expect(session.new_user_id).toBe('fuser-b');
  });

  it('does not pick a dropped token back up for a session already loaded', async () => {
    // The Continue answer names no submission, so the token stays unrecorded
    keepLinkTo();
    namingSubmission('fuser-b');
    const client = clientAnswering(
      { link: { confirm: true } },
      loadedSession({ new_user_id: 'fuser-b' })
    );
    await client.fetchSession();

    // A remount asks again and gets the loaded session back
    await client.fetchSession();

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(laterRequestHeaders()).toBeUndefined();
  });

  it('asks again at most once, whatever the second answer says', async () => {
    keepLinkTo();
    namingSubmission('fuser-b');
    let requests = 0;
    (apiFetch as jest.Mock).mockImplementation(() =>
      ++requests > 2
        ? Promise.reject(new Error('asked a third time'))
        : Promise.resolve(
            jsonResponse(linkResolvedSession({ new_user_id: 'fuser-a' }))
          )
    );
    const client = new FeatheryClient('form-key') as any;

    await client.fetchSession();

    expect(apiFetch).toHaveBeenCalledTimes(2);
  });
});

// The storage specs mock the cookie helpers; only here do they write a real
// document.cookie, which keeps a raw value only up to its first `;` or `=`
describe('a submission kept in the cookie fallback', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    featheryDoc().cookie = `${USER_KEY('tok')}=; max-age=0; path=/;`;
  });

  it('reads back a submission key with cookie syntax in it intact', () => {
    const blocked = () => {
      throw new Error('storage blocked');
    };
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);

    retainLinkToken('form-key', 'tok', 'acme; id=1, a b');

    expect(getStoredLinkCredentials('form-key').userId).toBe('acme; id=1, a b');
  });
});

describe('redeemLink', () => {
  it('posts the token and returns the submission it opens', async () => {
    const redemption = {
      fuser_key: 'fuser',
      collaborator_id: 'collab',
      device_secret: 'secret'
    };
    const client = clientReturning(redemption);

    await expect(client.redeemLink('tok')).resolves.toEqual(redemption);

    const [, url] = (apiFetch as jest.Mock).mock.calls[0];
    const options = requestOptions();
    expect(url).toContain('panel/link/redeem/');
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body)).toEqual({ token: 'tok' });
  });

  it('redeems nothing when the link was rejected', async () => {
    // A 403 is turned into the blocked form state inside _fetch, which then
    // resolves with nothing rather than a response.
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest.fn().mockResolvedValue(undefined);

    await expect(client.redeemLink('tok')).resolves.toBeUndefined();
  });

  it('forgets the stored token when the link was rejected', async () => {
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    openedWithLink('tok', 'secret');
    const client = clientRejecting('This link is not valid.');

    await expect(client.redeemLink('tok')).resolves.toBeUndefined();

    expect(storedToken()).toBeNull();
    expect(initState.linkToken).toBe('');
    expect(initState.linkSecret).toBe('');
  });

  it('forgets nothing when another form had already blocked the page', async () => {
    featheryWindow().localStorage.setItem(TOKEN_KEY, 'tok');
    featheryWindow().localStorage.setItem(SECRET_KEY('tok'), 'secret');
    initState.authenticationError = 'This link is not valid.';
    const client = clientReturning({});

    await expect(client.redeemLink('tok')).resolves.toBeUndefined();

    expect(apiFetch).not.toHaveBeenCalled();
    expect(storedToken()).toBe('tok');
    expect(featheryWindow().localStorage.getItem(SECRET_KEY('tok'))).toBe(
      'secret'
    );
  });

  it('surfaces a rate limit so the caller can offer a retry', async () => {
    const client = new FeatheryClient('form-key') as any;
    client._fetch = jest.fn().mockRejectedValue(new Error('Unknown error'));

    await expect(client.redeemLink('tok')).rejects.toThrow('Unknown error');
  });
});

// Last in the file because switching regions is module state: every case after
// one of these reads the hosts it leaves behind.
describe('the backend hosts a client request reaches', () => {
  it('leaves the CDN form fetch alone', async () => {
    // Pinned to a region whose API, static and CDN hosts all differ. Under
    // BACKEND_ENV=local or staging they are one origin, and this case would
    // pass or fail by accident rather than proving the exclusion.
    updateRegionApiUrls('ca');
    expect(new URL(CDN_URL).origin).not.toBe(new URL(API_URL).origin);
    openedWithLink('tok', 'secret');
    const client = clientReturning({});

    await client.fetchCacheForm();

    const [, url] = (apiFetch as jest.Mock).mock.calls[0];
    expect(url).toContain(new URL(CDN_URL).host);
    expect(requestHeaders()['X-Feathery-Link']).toBeUndefined();
  });

  it('follows a region switch to the new API host', async () => {
    // The wrapper reads the hosts per request, so a form that switched regions
    // still sends its credential to the region it is now talking to
    updateRegionApiUrls('eu');
    openedWithLink('tok', 'secret');
    const client = clientReturning({});

    await client.updateUserId('new-fuser');

    const [, url] = (apiFetch as jest.Mock).mock.calls[0];
    expect(url).toContain('api-eu.feathery.io');
    expect(requestHeaders()['X-Feathery-Link']).toBe('tok.secret');
  });
});
