/**
 * Zero-dependency bridge allowing FormContext to talk to Robin's mounted
 * document accessor without statically bundling `src/robin/document` (+ zod)
 * into every form.
 */
type DocumentAccessorFactory = (
  formUuid: string,
  form?: { hasDocumentElement: () => boolean }
) => any;

let registeredAccessor: DocumentAccessorFactory | null = null;
const pendingHostMounted = new Set<string>();

export function registerLiveDocumentAccessor(
  fn: DocumentAccessorFactory
): void {
  registeredAccessor = fn;
}

export function getLiveDocumentAccessor(): DocumentAccessorFactory | null {
  return registeredAccessor;
}

export function createFallbackLiveDocumentAccessor(
  formUuid: string,
  form?: { hasDocumentElement: () => boolean }
) {
  const notMounted = () => ({
    status: 'error',
    code: 'not-mounted',
    message: 'No document editor is mounted in this form.'
  });
  const resolve = () =>
    registeredAccessor ? registeredAccessor(formUuid, form) : null;

  return {
    descriptor() {
      return resolve()?.descriptor() ?? null;
    },
    outline(payload: unknown) {
      return resolve()?.outline(payload) ?? notMounted();
    },
    read(payload: unknown) {
      return resolve()?.read(payload) ?? notMounted();
    },
    find(payload: unknown) {
      return resolve()?.find(payload) ?? notMounted();
    },
    write(payload: unknown) {
      return resolve()?.write(payload) ?? notMounted();
    },
    resolve(payload: unknown) {
      return resolve()?.resolve(payload) ?? notMounted();
    },
    finishTurn() {
      resolve()?.finishTurn();
    },
    hasDocumentElement() {
      const live = resolve();
      if (live?.hasDocumentElement) return live.hasDocumentElement();
      return form?.hasDocumentElement?.() ?? false;
    },
    setHostMounted(mounted: boolean) {
      const live = resolve();
      if (live?.setHostMounted) {
        live.setHostMounted(mounted);
        return;
      }
      if (mounted) pendingHostMounted.add(formUuid);
      else pendingHostMounted.delete(formUuid);
    }
  };
}

export function drainPendingHostMounted(): string[] {
  const list = Array.from(pendingHostMounted);
  pendingHostMounted.clear();
  return list;
}
