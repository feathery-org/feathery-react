import React, { useCallback, useEffect, useState } from 'react';
import { authState } from '../../auth/authState';
import { featheryWindow } from '../../utils/browser';

/**
 * Lightweight Firebase reCAPTCHA hook kept separate from integrations/firebase.ts
 * so forms without Firebase auth never bundle Firebase integration code.
 */
export function useFirebaseRecaptchaLite(step: any) {
  useEffect(() => {
    if (
      !step ||
      !global.firebase ||
      !authState.client?.auth ||
      featheryWindow().firebaseRecaptchaVerifier
    )
      return;

    const verifier = new authState.client.auth.RecaptchaVerifier(
      'featheryRecaptcha',
      { size: 'invisible' }
    );
    featheryWindow().firebaseRecaptchaVerifier =
      authState.client.auth && verifier;
  }, [step?.id]);
}

/**
 * Lazy Flinks Connect hook: renders nothing and imports zero Flinks code
 * unless an ACTION_TRIGGER_FLINKS action is actually invoked.
 */
export function useFlinksConnectLazy() {
  const [flinksUrl, setFlinksUrl] = useState('');

  const openFlinksConnect = useCallback(
    async (
      client: any,
      onSuccess: () => void,
      onError: (err?: string) => void,
      flinksConfig: any,
      updateFieldValues: (fieldValues: any) => void
    ) => {
      const { getIframeAuthorizationToken, setupFlinks } = await import(
        '../../integrations/flinks/utils'
      );

      let token: string;
      let getToken = await getIframeAuthorizationToken(client);
      if (getToken.err) {
        return { err: getToken.err, fieldValues: {} };
      } else {
        token = getToken.token;
      }

      const instance =
        flinksConfig.metadata.environment === 'sandbox'
          ? 'toolbox'
          : flinksConfig.metadata.instance;

      let url = `https://${instance}-iframe.private.fin.ag/v2/?accountSelectorEnable=true&showAllOperationsAccounts=true&detailsAndStatementEnable=true&monthsOfStatements=MostRecent`;
      if (token) url += `&authorizeToken=${token}`;
      if (flinksConfig.metadata.environment === 'sandbox') url += '&demo=true';

      let accountId: string;
      setFlinksUrl(url);

      featheryWindow().addEventListener('message', async (e: any) => {
        const step = e.data.step;
        if (step === 'ERROR') onError();
        else if (step === 'ACCOUNT_SELECTED') {
          accountId = e.data.accountId;
        } else if (step === 'REDIRECT') {
          setFlinksUrl('');
          const loginId = new URLSearchParams(e.data.url).get('loginId');
          if (!loginId) return onError();

          getToken = await getIframeAuthorizationToken(client);
          if (getToken.err) onError(getToken.err);
          else token = getToken.token;

          const data = await setupFlinks(client, loginId, accountId, token);
          if (!data.err) updateFieldValues(data.fieldValues);
          return onSuccess();
        }
      });
    },
    []
  );

  const flinksFrame = flinksUrl ? (
    <div
      css={{
        position: 'fixed',
        backgroundColor: '#fff',
        minWidth: '100vw',
        height: '100%',
        overflow: 'hidden',
        zIndex: 9999
      }}
    >
      <button
        css={{
          backgroundColor: '#e2626e',
          color: '#fff',
          border: '2px solid #e2626e',
          padding: '8px 15px',
          borderRadius: '6px',
          position: 'absolute',
          top: '24px',
          left: '16px',
          fontWeight: '600',
          '&:hover': { cursor: 'pointer' }
        }}
        onClick={() => {
          setFlinksUrl('');
          featheryWindow().postMessage({ step: 'ERROR' });
        }}
      >
        Back
      </button>
      <iframe
        src={flinksUrl}
        css={{
          width: '100%',
          height: '100vh',
          border: 'none',
          outline: 'none',
          margin: 0,
          padding: 0
        }}
      />
    </div>
  ) : null;

  return { openFlinksConnect, flinksFrame };
}
