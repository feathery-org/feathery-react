import { fieldValues } from '../../utils/init';
import { ACTION_CONNECT_ACCOUNT } from '../../utils/elementActions';
import { featheryWindow } from '../../utils/browser';

export const ACCOUNT_CONNECT_POPUP_NAME = 'feathery-account-connect';

const ACCOUNT_CONNECT_POPUP_WIDTH = 620;
const ACCOUNT_CONNECT_POPUP_HEIGHT = 720;

export function getPopupFeatures() {
  const win = featheryWindow();
  const left = Math.max(
    0,
    win.screenX + (win.outerWidth - ACCOUNT_CONNECT_POPUP_WIDTH) / 2
  );
  const top = Math.max(
    0,
    win.screenY + (win.outerHeight - ACCOUNT_CONNECT_POPUP_HEIGHT) / 2
  );

  return [
    `width=${ACCOUNT_CONNECT_POPUP_WIDTH}`,
    `height=${ACCOUNT_CONNECT_POPUP_HEIGHT}`,
    `left=${Math.round(left)}`,
    `top=${Math.round(top)}`,
    'resizable=yes',
    'scrollbars=yes'
  ].join(',');
}

export const SALESFORCE_PROVIDER = 'salesforce-client-credentials';

export const PROVIDER_LABELS: Record<string, string> = {
  box: 'Box',
  [SALESFORCE_PROVIDER]: 'Salesforce',
  'charles-schwab': 'Charles Schwab',
  docusign: 'Docusign'
};

/** Providers that render a post-connect configuration step inside ConnectAccountModal. */
export const PROVIDERS_WITH_CONFIG = new Set(['box', SALESFORCE_PROVIDER]);

const PROVIDER_CONNECTION_FIELD: Record<string, string> = {
  'charles-schwab': 'connected'
};

export const connectionFieldKey = (provider: string) =>
  `feathery.connections.${provider}.${
    PROVIDER_CONNECTION_FIELD[provider] ?? 'email'
  }`;

const PROVIDER_CONFIG_FIELD: Record<string, string> = {
  box: 'folder_id'
};

export const configFieldKey = (provider: string) => {
  const field = PROVIDER_CONFIG_FIELD[provider];
  return field ? `feathery.connections.${provider}.${field}` : null;
};

export const hasEmailIdentity = (provider: string) =>
  !(provider in PROVIDER_CONNECTION_FIELD);

export const connectAccountButtonLabel = (
  provider: string,
  connectionValue?: string
) => {
  const label = PROVIDER_LABELS[provider] ?? provider;
  if (!connectionValue) return `Connect your ${label} account`;
  return hasEmailIdentity(provider) ? connectionValue : `${label} connected`;
};

export const managedConnectAccountElement = (element: any) => {
  const action = (element.properties?.actions ?? []).find(
    (a: any) => a.type === ACTION_CONNECT_ACCOUNT
  );
  if (!action || action.manage_button_label === false) return null;

  const text = connectAccountButtonLabel(
    action.provider,
    fieldValues[connectionFieldKey(action.provider)] as string | undefined
  );
  const [firstRun] = element.properties.text_formatted ?? [];
  return {
    ...element,
    properties: {
      ...element.properties,
      text,
      text_formatted: [{ ...firstRun, insert: text }]
    }
  };
};
