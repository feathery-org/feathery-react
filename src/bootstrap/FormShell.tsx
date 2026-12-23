import React, { useEffect, useState } from 'react';
import type { Props as FormProps } from '../Form';
import { generateId } from '../utils/id';
import { runningInClient } from '../utils/browser';
import { startFormBootstrap } from './prefetch';

type FormModule = typeof import('../Form');

let cachedFormModule: FormModule | null = null;

/**
 * Stage 1 ultra-thin <Form /> bootstrap shell.
 * Immediately launches schema fetch + Stage 2 runtime chunk download in
 * parallel on mount, avoiding any serial JS -> network waterfall.
 */
export function JSFormShell(
  props: FormProps & {
    _internalId: string;
    _isAuthLoading?: boolean;
    _bypassCDN?: boolean;
    _pollFuserData?: boolean;
  }
) {
  const [mod, setMod] = useState<FormModule | null>(() => cachedFormModule);

  // Kick off parallel fetch + Stage 2 chunk download on first render in client
  if (!cachedFormModule && runningInClient() && props.formId) {
    startFormBootstrap({
      formId: props.formId,
      draft: props._draft,
      bypassCDN: props._bypassCDN,
      language: props.language,
      secret: props.secret
    });
  }

  useEffect(() => {
    if (mod || !runningInClient() || !props.formId) return;
    let cancelled = false;
    startFormBootstrap({
      formId: props.formId,
      draft: props._draft,
      bypassCDN: props._bypassCDN,
      language: props.language,
      secret: props.secret
    })
      .then((loaded) => {
        cachedFormModule = loaded;
        if (!cancelled) setMod(loaded);
      })
      .catch((err) => {
        console.error('Feathery: failed to load form runtime', err);
      });
    return () => {
      cancelled = true;
    };
  }, [
    mod,
    props.formId,
    props._draft,
    props._bypassCDN,
    props.language,
    props.secret
  ]);

  if (!props.formId || !runningInClient()) return null;

  if (!mod) {
    if (props.initialLoader && typeof props.initialLoader !== 'boolean') {
      return <>{props.initialLoader}</>;
    }
    return null;
  }

  const LoadedJSForm = mod.JSForm;
  return <LoadedJSForm {...props} />;
}

export default function FormShell(props: FormProps) {
  const [internalId] = useState(() => (runningInClient() ? generateId() : ''));
  return <JSFormShell {...props} _internalId={internalId} />;
}
