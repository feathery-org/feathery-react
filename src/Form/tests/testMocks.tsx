// Ensure JSX transform has React in scope
import React from 'react';

export type MockClickActionElement = {
  id: string;
  properties: Record<string, any>;
  repeat?: number;
};

// Router mocks
jest.mock('../../hooks/router', () => {
  return {
    RouterProvider: ({ children }: any) => <>{children}</>,
    useNavigate: () => jest.fn(),
    useLocation: () => ({ pathname: '/', search: '', hash: '' })
  };
});

// lodash.debounce mock: run immediately and expose cancel()
jest.mock('lodash.debounce', () => {
  return (fn: any) => {
    const wrapped: any = (...args: any[]) => fn(...args);
    wrapped.cancel = jest.fn();
    return wrapped;
  };
});

// Hydration utilities
jest.mock('../../utils/hydration', () => ({
  calculateStepCSS: () => ({ backgroundColor: 'transparent' }),
  calculateGlobalCSS: () => ({ getTarget: () => ({}) })
}));

// Array utils
jest.mock('../../utils/array', () => ({
  isEmptyArray: (v: any) => Array.isArray(v) && v.length === 0,
  justInsert: (arr: any[], val: any, idx: number) => {
    const c = arr.slice();
    c[idx] = val;
    return c;
  },
  justRemove: (arr: any[], idx: number) =>
    arr.filter((_: any, i: number) => i !== idx),
  // Mirrors the real toList: arrays pass through, null/undefined become [],
  // and only coerceCSV callers get a comma split.
  toList: (v: any, coerceCSV = false) => {
    if (Array.isArray(v)) return v;
    if ([null, undefined].includes(v)) return [];
    if (coerceCSV && typeof v === 'string')
      return v.split(',').map((s: string) => s.trim());
    return [v];
  }
}));

// Repeat utils
jest.mock('../../utils/repeat', () => ({
  getContainerById: () => undefined,
  getFieldsInRepeat: () => [],
  getRepeatedContainer: () => undefined,
  getRepeatErrorOwnerIds: () => []
}));

// Hide and repeats
jest.mock('../../utils/hideAndRepeats', () => {
  const state = { visiblePositions: {} as Record<string, boolean[]> };
  return {
    getHideIfReferences: () => new Set(),
    getTextVariableReferences: () => new Set(),
    getPositionKey: () => 'k',
    getVisiblePositions: jest.fn(() => state.visiblePositions),
    _spies: state
  };
});

// Validation
jest.mock('../../utils/validation', () => {
  const state = {
    invalid: false,
    fieldValid: true,
    restoreSliderValues: jest.fn()
  };
  return {
    validateElements: jest.fn(() => ({
      invalid: state.invalid,
      inlineErrors: {}
    })),
    // Render visibility with sliders settled, which the mocks leave unchanged
    getSettledVisiblePositions: jest.fn((step: any, internalId: string) =>
      jest
        .requireMock('../../utils/hideAndRepeats')
        .getVisiblePositions(step, internalId)
    ),
    storeAlignedSliderValues: jest.fn((_step: any, positions: any) => ({
      visiblePositions: positions,
      restore: state.restoreSliderValues
    })),
    isFieldValid: jest.fn(() => state.fieldValid),
    validators: { phone: () => true, email: () => true },
    _spies: state
  };
});

// Init and globals
jest.mock('../../utils/init', () => {
  const initState = {
    isTestEnv: true,
    language: 'en',
    formSessions: {},
    renderCallbacks: {},
    redirectCallbacks: {},
    remountCallbacks: {},
    defaultErrors: {},
    userId: '',
    collaboratorId: '',
    overrideUserId: false,
    linkToken: '',
    linkSecret: ''
  };
  const fieldValues: Record<string, any> = {};
  return {
    defaultClient: {
      flushCustomFields: jest.fn(),
      unsavedCustomFields: () => ({})
    },
    FieldValues: {} as any,
    fieldValues,
    setFieldValues: (values: Record<string, any>) =>
      Object.assign(fieldValues, values),
    fileRetryStatus: {} as any,
    initState,
    initInfo: jest.fn(() => ({
      userId: '',
      sdkKey: '',
      formSessions: {},
      renderCallbacks: {},
      redirectCallbacks: {},
      remountCallbacks: {},
      defaultErrors: {}
    })),
    adoptLinkRedemption: jest.fn(),
    updateUserId: jest.fn()
  };
});

// Form helper functions
jest.mock('../../utils/formHelperFunctions', () => ({
  getAllElements: () => [],
  getABVariant: (stepRes: any) => stepRes,
  clearBrowserErrors: () => {},
  httpHelpers: () => ({}),
  isElementInViewport: () => true,
  lookUpTrigger: () => ({}),
  mapFormSettingsResponse: (res: any) => ({
    authSensitiveActionsOnly: res.auth_sensitive_actions_only ?? false,
    autosave: res.autosave ?? false
  }),
  prioritizeActions: (a: any) => a,
  registerRenderCallback: () => {},
  remountAllForms: jest.fn(),
  rerenderAllForms: () => {},
  setFormElementError: jest.fn(),
  updateCustomCSS: () => {},
  updateCustomHead: () => {}
}));

// Field helper functions
jest.mock('../../utils/fieldHelperFunctions', () => ({
  _spies: {
    formattedFields: {} as Record<string, any>
  },
  castHiddenVal: (_: any, v: any) => v,
  castServarVal: (_: any, v: any) => v,
  FieldOptions: {},
  FieldProperties: {},
  FieldStyles: {},
  FILE_FIELD_TYPES: [],
  formatStepFields: jest.fn(() => {
    const { _spies } = jest.requireMock('../../utils/fieldHelperFunctions');
    return Object.fromEntries(
      Object.entries(_spies.formattedFields).map(([key, value]: any) => [
        key,
        { ...value }
      ])
    );
  }),
  formatAllFormFields: () => ({}),
  getAllFields: () => ({}),
  getDefaultFieldValue: () => '',
  getDefaultFormFieldValue: () => '',
  getFieldValue: () => ({ value: '', valueList: undefined }),
  isValidFieldIdentifier: () => true,
  normalizeRepeatArrayValue: (value: any) => value,
  saveInitialValuesAndUrlParams: () => {},
  shapeStepSubmissionFields: (
    _step: any,
    _visiblePositions: any,
    _saveHideIfFields?: boolean,
    servarByKey?: Map<string, any>,
    formattedFields?: Record<string, any>
  ) => {
    const { _spies } = jest.requireMock('../../utils/fieldHelperFunctions');
    const source = formattedFields ?? _spies.formattedFields;
    return Object.entries(source).map(([key, val]: any) => ({
      key,
      type: val.type,
      value: val.value,
      servar: servarByKey?.get(key)
    }));
  },
  stripEmptyRepeatEntries: (value: any) => value,
  unsavedStepAnswers: jest.fn(() => ({})),
  updateStepFieldOptions: () => {},
  updateStepFieldProperties: () => {},
  updateStepFieldStyles: () => {}
}));

// Step helper functions
jest.mock('../../utils/stepHelperFunctions', () => ({
  changeStep: (_n: any, _o: any, _s: any, setStepKey: any) => {
    // Simulate successful step change
    setStepKey(_n);
    return true;
  },
  getInitialStep: ({ initialStepId }: any) => initialStepId || 'step-1',
  getNewStepUrl: (k: string) => `/#${k}`,
  getOrigin: () => ({ key: 'origin' }),
  getPrevStepKey: jest.fn(() => ''),
  getUrlHash: () => '',
  isStepTerminal: () => false,
  isValidFieldIdentifier: () => true,
  lookUpTrigger: () => ({}),
  mapFormSettingsResponse: () => ({ shared_codes: [] }),
  nextStepKey: jest.fn(() => undefined),
  recurseProgressDepth: () => [0, 1],
  setUrlStepHash: jest.fn()
}));

// Grid mock: no out of scope captures, only uses props
jest.mock('../grid', () => {
  const state = { actions: [] as any[], submit: false, form: null as any };
  const GridMock = ({ form }: any) => {
    state.form = form;
    return (
      <button
        data-testid='btn'
        type='button' // prevent implicit form submit
        onClick={() =>
          form.buttonOnClick({
            id: 'b1',
            properties: { actions: state.actions, submit: state.submit },
            repeat: 0
          } as MockClickActionElement)
        }
      >
        trigger
      </button>
    );
  };
  return { __esModule: true, default: GridMock, _spies: state };
});

jest.mock('../components/DevNavBar', () => () => null);
jest.mock('../../elements/components/Watermark', () => () => null);
jest.mock('../../elements/components/Lottie', () => () => null);
jest.mock('../../elements/components/QuikFormViewer', () => () => null);
jest.mock('../../elements/components/Spinner', () => () => null);

// Integrations and utils
jest.mock('../../integrations/firebase', () => ({
  useFirebaseRecaptcha: () => {}
}));
jest.mock('../../integrations/plaid', () => ({ openPlaidLink: jest.fn() }));
jest.mock('../../integrations/stripe', () => ({
  addToCart: jest.fn(),
  checkForPaymentCheckoutCompletion: jest.fn(),
  getCart: jest.fn(() => ({})),
  getLiveOrTestProduct: jest.fn(),
  getSimplifiedProducts: jest.fn(() => ({})),
  isProductInPurchaseSelections: jest.fn(() => false),
  purchaseCart: jest.fn(),
  removeFromCart: jest.fn(),
  setupPaymentMethod: jest.fn(),
  usePayments: jest.fn(() => [() => null, jest.fn()])
}));
jest.mock('../../integrations/persona', () => ({ triggerPersona: jest.fn() }));
jest.mock('../../integrations/alloy', () => ({ verifyAlloyId: jest.fn() }));
jest.mock('../../integrations/flinks', () => ({
  useFlinksConnect: jest.fn(() => ({
    openFlinksConnect: jest.fn(),
    flinksFrame: null
  }))
}));

jest.mock('../../utils/browser', () => {
  const history: any = {
    state: null,
    go: jest.fn()
  };
  history.pushState = jest.fn((nextState: any) => {
    history.state = nextState;
  });
  history.replaceState = jest.fn((nextState: any) => {
    history.state = nextState;
  });
  const state = {
    confirm: jest.fn(),
    open: jest.fn(),
    dispatchEvent: jest.fn(),
    history,
    location: { href: 'https://example.com/', pathname: '/', search: '' },
    getCookie: jest.fn(),
    setCookie: jest.fn()
  };
  return {
    downloadAllFileUrls: jest.fn(),
    featheryDoc: () => globalThis.document,
    getCookie: state.getCookie,
    setCookie: state.setCookie,
    featheryWindow: () => ({
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      scrollTo: jest.fn(),
      confirm: state.confirm,
      open: state.open,
      dispatchEvent: state.dispatchEvent,
      history: state.history,
      location: state.location
    }),
    isIOS: () => false,
    openTab: jest.fn(),
    runningInClient: () => true,
    _spies: state
  };
});

jest.mock('../../elements/styles', () => ({
  DEFAULT_MOBILE_BREAKPOINT: 480,
  getViewport: () => ({})
}));

jest.mock('../../utils/formContext', () => ({ getFormContext: () => ({}) }));
jest.mock('../../utils/sensitiveActions', () => ({
  getPrivateActions: () => ({})
}));

jest.mock('uuid', () => ({ v4: () => 'uuid-1' }));

// internalState and setter
jest.mock('../../utils/internalState', () => ({
  __esModule: true,
  default: { sharedCodes: [] },
  setFormInternalState: jest.fn()
}));

// Auth flow
jest.mock('../../auth/internal/useFormAuth', () => ({
  __esModule: true,
  default: () => () => ''
}));

jest.mock('../../auth/LoginForm', () => ({
  authState: { authId: null, redirectAfterLogin: false, hasRedirected: false }
}));
jest.mock('../../auth/internal/utils', () => ({
  getAuthIntegrationMetadata: () => ({}),
  isTerminalStepAuth: () => false
}));

jest.mock('../../auth/internal/AuthIntegrationInterface', () => ({
  __esModule: true,
  default: {
    sendSms: jest.fn(),
    verifySMSOTP: jest.fn(),
    sendMagicLink: jest.fn(),
    oauthRedirect: jest.fn(),
    inferAuthLogout: jest.fn()
  }
}));

// useLoader with internal spies exposed
jest.mock('../../hooks/useLoader', () => {
  const clearLoaders = jest.fn();
  const setLoaders = jest.fn();
  return {
    __esModule: true,
    default: () => ({
      clearLoaders,
      stepLoader: null,
      buttonLoaders: {},
      setLoaders
    }),
    _spies: { clearLoaders, setLoaders }
  };
});

// Recaptcha
jest.mock('../../integrations/recaptcha', () => ({
  installRecaptcha: jest.fn(),
  verifyRecaptcha: jest.fn().mockResolvedValue(false)
}));

// Offline handler
jest.mock('../../utils/offlineRequestHandler', () => ({
  useOfflineRequestHandler: () => {}
}));

// Document util
jest.mock('../../utils/document', () => ({
  getSignUrl: () => 'https://example.com/sign',
  // Form/index.tsx imports this too; without a stub, any test that reaches the
  // Generate Documents action branch dies on "is not a function".
  editorContainerId: () => ''
}));

// Poll hook
jest.mock('../../hooks/usePollFuserData', () => ({
  __esModule: true,
  default: jest.fn()
}));

// FeatheryClient mock with a REAL step so activeStep renders and Grid appears
jest.mock('../../utils/featheryClient', () => {
  const inviteCollaboratorSpy = jest
    .fn()
    .mockResolvedValue({ ok: true, payload: { collaborators: [] } });
  const redeemLinkSpy = jest.fn();
  const registerEventSpy = jest.fn().mockResolvedValue(undefined);
  const submitStepSpy = jest.fn().mockResolvedValue(undefined);
  const submitCustomSpy = jest.fn().mockResolvedValue(undefined);
  const submitFilesSpy = jest.fn().mockResolvedValue(undefined);
  const autosaveFilesSpy = jest.fn().mockResolvedValue(undefined);
  const discardPendingCustomFieldSpy = jest.fn();
  const unsavedCustomFieldsSpy = jest.fn(() => ({}));
  const runServerSideLogicRuleSpy = jest.fn().mockResolvedValue({});
  const forgetUploadedFileSpy = jest.fn();
  // Lets a test answer the session fetch with something other than a loadable
  // step (e.g. the access link flags that carry no form data), turn the form
  // off, or fail the session outright.
  const state = {
    session: null as any,
    sessionError: null as any,
    formError: null as any,
    formOff: false,
    authSensitiveActionsOnly: false,
    // undefined mimics a payload from before the backend sent the flag
    sessionGated: false as boolean | undefined,
    // Lets a test give the single step its own elements (e.g. a button whose
    // action gates the step) instead of the empty default.
    steps: null as any[] | null,
    // The form-level autosave setting
    autosave: false,
    logicRules: [] as any[]
  };

  class MockClient {
    // Return one step so getNewStep can set activeStep and render Grid
    fetchForm = async () => {
      if (state.formError) throw state.formError;
      return {
        steps: state.steps ?? [
          {
            key: 'step-1',
            id: 's1',
            servar_fields: [],
            buttons: [],
            next_conditions: []
          }
        ],
        form_name: 'Test Form',
        auth_sensitive_actions_only: state.authSensitiveActionsOnly,
        session_gated: state.sessionGated,
        completion_behavior: '',
        formOff: state.formOff,
        logic_rules: state.logicRules,
        shared_codes: [],
        track_hashes: false,
        autosave: state.autosave
      };
    };

    fetchSession = async () => {
      if (state.sessionError) throw state.sessionError;
      return [
        state.session ?? {
          current_step_key: 'step-1',
          collaborator: {},
          integrations: null,
          back_nav_map: {},
          servars: [],
          hidden_fields: {},
          production: false,
          track_location: false
        },
        {}
      ];
    };

    submitStep = submitStepSpy;
    submitCustom = submitCustomSpy;
    submitFiles = submitFilesSpy;
    autosaveFiles = autosaveFilesSpy;
    discardPendingCustomField = discardPendingCustomFieldSpy;
    forgetUploadedFile = forgetUploadedFileSpy;
    unsavedCustomFields = unsavedCustomFieldsSpy;
    runServerSideLogicRule = runServerSideLogicRuleSpy;
    autosaveEnabled = false;
    registerEvent = registerEventSpy;
    runAIExtraction = jest.fn();
    forwardInboxEmail = jest.fn();
    flushCustomFields = jest.fn();
    listAccountCredentials = jest.fn().mockResolvedValue(null);
    startAccountConnect = jest.fn();
    getAccountConnectStatus = jest.fn();
    inviteCollaborator = inviteCollaboratorSpy;
    redeemLink = redeemLinkSpy;
    offlineRequestHandler = { dbHasRequest: async () => false };
  }

  return {
    __esModule: true,
    default: MockClient,
    _spies: {
      inviteCollaborator: inviteCollaboratorSpy,
      redeemLink: redeemLinkSpy,
      registerEvent: registerEventSpy,
      submitStep: submitStepSpy,
      submitCustom: submitCustomSpy,
      submitFiles: submitFilesSpy,
      autosaveFiles: autosaveFilesSpy,
      discardPendingCustomField: discardPendingCustomFieldSpy,
      forgetUploadedFile: forgetUploadedFileSpy,
      unsavedCustomFields: unsavedCustomFieldsSpy,
      runServerSideLogicRule: runServerSideLogicRuleSpy,
      state
    }
  };
});

// ReactPortal passthrough
jest.mock('../components/ReactPortal', () => ({ children }: any) => (
  <>{children}</>
));

// useCheckButtonAction mock with internal spies exported for assertions
jest.mock('../hooks/useCheckButtonAction', () => {
  const buttonActionStateRef: { current: any } = { current: null };
  const setButtonLoaderRef = { current: jest.fn() };
  const clearLoadersRef = { current: jest.fn() };

  const isButtonActionRunning = jest.fn(
    () =>
      !!(
        buttonActionStateRef.current?.isElementActionRunning ||
        buttonActionStateRef.current?.isUserLogicRunning
      )
  );

  // Simplified implementations
  const updateButtonActionState = jest.fn(
    (elementType: string, element: any) => {
      const isRunning = elementType === 'button';

      buttonActionStateRef.current = isRunning
        ? { button: element, isElementActionRunning: true }
        : null;
    }
  );

  const clearButtonActionState = jest.fn(() => {
    if (buttonActionStateRef.current) {
      buttonActionStateRef.current.isElementActionRunning = false;
    }
  });

  const setUserLogicRunning = jest.fn(async (isRunning: boolean) => {
    if (!buttonActionStateRef.current) return;
    buttonActionStateRef.current.isUserLogicRunning = isRunning;
    _setButtonLoading(isRunning);
  });

  const _setButtonLoading = jest.fn(async (isLoading: boolean) => {
    if (!buttonActionStateRef?.current?.button) {
      return;
    }
    if (isLoading) {
      await setButtonLoaderRef.current(buttonActionStateRef.current.button);
    } else if (!isButtonActionRunning()) {
      clearLoadersRef.current();
    }
  });

  // Hook entry
  const useCheckButtonAction = (
    setButtonLoader = jest.fn(),
    clearLoaders = jest.fn()
  ) => {
    setButtonLoaderRef.current = setButtonLoader;
    clearLoadersRef.current = clearLoaders;
    return {
      buttonActionStateRef,
      isButtonActionRunning,
      updateButtonActionState,
      clearButtonActionState,
      setUserLogicRunning,
      _setButtonLoading
    };
  };

  return {
    __esModule: true,
    useCheckButtonAction,
    _spies: {
      buttonActionStateRef,
      setButtonLoaderRef,
      clearLoadersRef,
      updateButtonActionState,
      clearButtonActionState,
      setUserLogicRunning,
      isButtonActionRunning
    }
  };
});

// Expose spies from mocked useCheckButtonAction for tests
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const CheckButtonActionMod: any = jest.requireMock(
  '../hooks/useCheckButtonAction'
);

// Expose the mocked Grid's click action configuration for Form integration
// tests without replacing the mock per test.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const GridMod: any = jest.requireMock('../grid');

// Expose the browser confirmation mock used by Form integration tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const BrowserMod: any = jest.requireMock('../../utils/browser');

// Lets tests force step validation to fail.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ValidationMod: any = jest.requireMock('../../utils/validation');

// Controls the visibility snapshot returned before and after awaited logic.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const HideAndRepeatsMod: any = jest.requireMock(
  '../../utils/hideAndRepeats'
);

// Exposes the mocked setFormElementError spy for assertions on surfaced
// element errors (e.g. a connect_account popup-blocked/OAuth failure).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const FormHelperMod: any = jest.requireMock(
  '../../utils/formHelperFunctions'
);

// Controls the field snapshot that submitStep receives.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const FieldHelperMod: any = jest.requireMock(
  '../../utils/fieldHelperFunctions'
);

// Exposes the mocked client's collaborator invite call for assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ClientMod: any = jest.requireMock('../../utils/featheryClient');

// Exposes the mocked fuser data poll so tests can assert when polling is on.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const PollFuserDataMod: any = jest.requireMock(
  '../../hooks/usePollFuserData'
);

// Lets tests control the step Back navigates to.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const StepHelperMod: any = jest.requireMock(
  '../../utils/stepHelperFunctions'
);
