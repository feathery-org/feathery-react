import { createContext, useContext } from 'react';

export const AuthContext = createContext<any>(null);

export const useAuthClient = () => useContext(AuthContext);

export const authState = {
  client: null as any,
  authId: '',
  authType: '',
  authFormKey: '',
  // This is a flag so we only redirect to the login start step immediately
  // after auth, not during other form navigation
  redirectAfterLogin: false,
  hasRedirected: false,
  sentAuth: false,
  setAuthId: (newId: string) => {
    authState.authId = newId;
  },
  setClient: (newClient: any) => {
    authState.client = newClient;
  },
  onLogin: () => {},
  onLogout: () => {}
};
