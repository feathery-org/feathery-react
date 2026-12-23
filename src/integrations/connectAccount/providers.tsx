import React from 'react';
import BoxFolderPicker from './BoxFolderPicker';
import SalesforceConnection from './SalesforceConnection';
import { SALESFORCE_PROVIDER } from './providerMeta';

export {
  SALESFORCE_PROVIDER,
  PROVIDER_LABELS,
  PROVIDERS_WITH_CONFIG,
  connectionFieldKey,
  configFieldKey,
  hasEmailIdentity,
  connectAccountButtonLabel,
  managedConnectAccountElement
} from './providerMeta';

export type ProviderFooterAction = {
  label: string;
  disabled: boolean;
  onClick: () => void | Promise<void>;
};

export type ProviderConfigProps = {
  client: any;
  provider: string;
  onSaved: (values: Record<string, string>) => void;
  onError: (message: string) => void;
  onClearError?: () => void;
  onFooterActionChange?: (action: ProviderFooterAction | null) => void;
};

export const CONFIG_COMPONENTS: Record<
  string,
  React.ComponentType<ProviderConfigProps>
> = {
  box: BoxFolderPicker,
  [SALESFORCE_PROVIDER]: SalesforceConnection
};
