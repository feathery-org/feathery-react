import type { LogicRule } from '../../types/Form';

export interface FormCapabilities {
  hasClientLogic: boolean;
  hasLoadRules: boolean;
  hasSharedCode: boolean;
  hasStripe: boolean;
  hasDocumentEditor: boolean;
  hasRecaptcha: boolean;
  enabledIntegrations: string[];
}

/**
 * Computes a deterministic capability manifest from the form schema + session.
 * Drives Stage 2 / Stage 3 prefetching so forms only download subsystems
 * (logic runner, acorn shared-code parser, Stripe, DocumentEditor, analytics)
 * that they actually configure.
 */
export function computeFormCapabilities(
  schema: any,
  session?: any
): FormCapabilities {
  const logicRules: LogicRule[] = schema?.logic_rules ?? [];
  const sharedCodes = schema?.shared_codes ?? [];
  const steps = Array.isArray(schema?.steps)
    ? schema.steps
    : Object.values(schema?.steps ?? {});
  const integrations = session?.integrations ?? {};

  const hasClientLogic = logicRules.some((r: any) => !r.server_side);
  const hasLoadRules = logicRules.some(
    (r: any) => r.trigger_event === 'form_load' || r.trigger_event === 'load'
  );
  const hasSharedCode = Array.isArray(sharedCodes)
    ? sharedCodes.length > 0
    : Object.keys(sharedCodes).length > 0;
  const hasStripe = Boolean(integrations?.stripe);
  const hasDocumentEditor = steps.some((step: any) =>
    (step?.subgrids ?? []).some((sg: any) =>
      Boolean(sg?.properties?.document_editor)
    )
  );
  const hasRecaptcha = Boolean(schema?.production);
  const enabledIntegrations = Object.keys(integrations).filter((k) =>
    Boolean(integrations[k])
  );

  return {
    hasClientLogic,
    hasLoadRules,
    hasSharedCode,
    hasStripe,
    hasDocumentEditor,
    hasRecaptcha,
    enabledIntegrations
  };
}

/**
 * Prefetches optional Stage 3 runtime chunks strictly according to what the
 * form's capability manifest actually needs.
 */
export function prefetchCapabilities(caps: FormCapabilities): void {
  if (caps.hasClientLogic) {
    import('../logic').catch(() => {});
  }
  if (caps.hasSharedCode) {
    import('../sharedCodeParser').catch(() => {});
  }
  if (caps.hasStripe) {
    import('../../integrations/stripe').catch(() => {});
  }
  if (caps.hasDocumentEditor) {
    import(
      '../../elements/components/DocumentEditor/DocumentEditorContainer'
    ).catch(() => {});
  }
}
