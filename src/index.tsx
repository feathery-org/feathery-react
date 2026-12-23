import { createRoot, Root } from 'react-dom/client';
import Form, { JSFormShell } from './bootstrap/FormShell';
import {
  Elements,
  LoginForm,
  StyledContainer,
  DocxEditor,
  createFormToolActions
} from './bootstrap/lazyExports';
import type { Props as FormProps } from './Form';
import {
  init,
  updateUserId,
  setFieldValuesByLogic as setFieldValues,
  getFieldValues,
  updateTheme
} from './utils/init';
import type { OPERATOR_CODE } from './utils/logic';
import { featheryDoc } from './utils/browser';
import { generateId } from './utils/id';
import type { FormContext } from './types/Form';
import useAuthClient from './auth/useAuthClient';
import { resolveLabelStyle } from './elements/utils/labelStyleResolver';
import { getImageAltText } from './utils/accessibility';
import type { DocxEditorProps } from './elements/components/DocxEditor';
import type { StyledContainerProps } from './Form/grid/StyledContainer';

const mountedForms: Record<string, Root> = {};

/**
 * Utility function which renders a form with the provided props in the DOM element with the provided ID.
 * @param {string} elementId The ID of the DOM element to hold the form
 * @param {Object} props The props defined on the *Form* component
 */
function renderAt(elementId: any, props: FormProps, loginEnabled = false) {
  const container = featheryDoc().getElementById(elementId);

  if (mountedForms[elementId]) {
    mountedForms[elementId].unmount();
  }

  const root = createRoot(container);
  const destroy = () => {
    if (mountedForms[elementId]) {
      mountedForms[elementId].unmount();
      delete mountedForms[elementId];
    }
  };
  mountedForms[elementId] = root;

  const uuid = generateId();
  const formProps = { ...props, _internalId: uuid };

  const component = loginEnabled ? (
    <LoginForm formProps={formProps} />
  ) : (
    <JSFormShell {...formProps} />
  );

  root.render(component);

  // Lazy FormContext proxy so renderAt never forces formContext.ts into Stage 1.
  let cachedContext: FormContext | null = null;
  const loadContext = () =>
    import('./utils/formContext').then(({ getFormContext }) => {
      cachedContext = getFormContext(uuid);
      return cachedContext;
    });
  // Warm in parallel with Stage 2 runtime
  loadContext().catch(() => {});

  const contextProxy = new Proxy({ destroy } as any, {
    get(target, prop) {
      if (prop === 'destroy') return target.destroy;
      if (cachedContext && prop in cachedContext) {
        return (cachedContext as any)[prop];
      }
      return (...args: any[]) =>
        loadContext().then((ctx: any) => {
          const fn = ctx?.[prop];
          return typeof fn === 'function' ? fn.apply(ctx, args) : fn;
        });
    }
  });

  return contextProxy;
}

// Entrypoint for globally namespaced JS library
const Feathery = {
  Form,
  Elements,
  init,
  updateUserId,
  updateTheme,
  setFieldValues,
  getFieldValues,
  renderAt
};

export {
  Form,
  Elements,
  init,
  updateUserId,
  updateTheme,
  setFieldValues,
  getFieldValues,
  resolveLabelStyle,
  getImageAltText,
  renderAt,
  LoginForm,
  useAuthClient,
  Feathery,
  StyledContainer,
  DocxEditor,
  createFormToolActions
};

export type {
  OPERATOR_CODE,
  FormContext,
  DocxEditorProps,
  StyledContainerProps
};
