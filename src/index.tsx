import { createRoot, Root } from 'react-dom/client';
import Elements from './elements';
import Form, { JSForm, Props as FormProps, StyledContainer } from './Form';
import {
  init,
  updateUserId,
  setFieldValuesByLogic as setFieldValues,
  getFieldValues,
  updateTheme
} from './utils/init';
import { OPERATOR_CODE } from './utils/logic';
import { featheryDoc } from './utils/browser';
import { getFormContext } from './utils/formContext';
import { v4 as uuidv4 } from 'uuid';
import { FormContext } from './types/Form';
import LoginForm from './auth/LoginForm';
import useAuthClient from './auth/useAuthClient';
import { resolveLabelStyle } from './elements/utils/labelStyleResolver';
import { getImageAltText } from './utils/accessibility';
import DocxEditor, { DocxEditorProps } from './elements/components/DocxEditor';
import { createFormToolActions } from './robin/frontendToolBridge/handlers';
import './utils/polyfills';

const mountedForms: Record<string, Root> = {};
/**
 * Renders a Feathery form into an existing element on your page.
 *
 * @param elementId - ID of the DOM element to render the form into.
 * @param options - The form to show and how it behaves. See the options below. Only `formId` is required.
 * @returns The form's {@link FormContext} plus a `destroy()` method that unmounts the form.
 *
 * @remarks
 * Call {@link init} first. Event handlers receive a {@link FormContext} with form state
 * and functions, plus extra properties for that event. They can be async.
 *
 * Calling `renderAt` again with the same `elementId` destroys the form already
 * rendered there before rendering the new one.
 *
 * @example
 * ```html
 * <script src="https://cdn.jsdelivr.net/npm/@feathery/react@latest/umd/index.js"></script>
 * <div id="container"></div>
 * <script>
 *   Feathery.init('<SDKKey>');
 *   const context = Feathery.renderAt('container', {
 *     formId: '<formId>',
 *     onSubmit: (context) => console.log(context.submitFields)
 *   });
 *   // Later, e.g. on a button click
 *   const errors = context.validateStep();
 * </script>
 * ```
 *
 * @example
 * Unmount the form when you no longer need it:
 * ```js
 * const { destroy } = Feathery.renderAt('container', { formId: 'aBcDeF' });
 * destroy();
 * ```
 *
 * @category Components
 */
function renderAt(
  elementId: string,
  options: FormProps
): FormContext & { destroy: () => void };
/** @internal */
function renderAt(
  elementId: string,
  props: FormProps,
  loginEnabled?: boolean
): FormContext & { destroy: () => void };
function renderAt(elementId: string, props: FormProps, loginEnabled = false) {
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

  const uuid = uuidv4();

  const formProps = { ...props, _internalId: uuid };

  const component = loginEnabled ? (
    <LoginForm formProps={formProps} />
  ) : (
    <JSForm {...formProps} />
  );

  root.render(component);

  return {
    ...getFormContext(uuid),
    destroy
  };
}

// Entrypoint for globally namespaced JS library
/** @internal */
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

export type { OPERATOR_CODE, FormContext, DocxEditorProps };
export type { StyledContainerProps } from './Form/grid/StyledContainer';
