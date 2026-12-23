import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type {
  ElementFrameMessage,
  ElementFrameRenderMessage,
  LoadedElement
} from './contract';
import { ElementHost } from './ElementHost';
import { loadDefinition, loadDefinitionFromCode } from './loader';

// The frame is sandboxed to an opaque origin and cannot name its parent's
// origin, so messages go to '*'. They carry nothing but layout and preview data.
function post(message: ElementFrameMessage) {
  // eslint-disable-next-line no-restricted-globals
  window.parent.postMessage(message, '*');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sourceKey(source: ElementFrameRenderMessage['source']): string {
  return 'code' in source ? `code:${source.code}` : `url:${source.artifactUrl}`;
}

function ElementFrame() {
  const [request, setRequest] = useState<ElementFrameRenderMessage | null>(
    null
  );
  const [loaded, setLoaded] = useState<{
    key: string;
    element: LoadedElement;
  } | null>(null);
  const [value, setValue] = useState<unknown>(null);
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // eslint-disable-next-line no-restricted-globals
      if (event.source !== window.parent) return;
      const data = event.data as ElementFrameMessage | undefined;
      if (data?.type !== 'feathery-element:render') return;
      setRequest(data);
      setValue(data.value ?? null);
    };
    // eslint-disable-next-line no-restricted-globals
    window.addEventListener('message', onMessage);
    post({ type: 'feathery-element:ready' });
    // eslint-disable-next-line no-restricted-globals
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const key = request ? sourceKey(request.source) : '';
  useEffect(() => {
    if (!request) return;
    let current = true;
    const { source } = request;
    const loading =
      'code' in source
        ? loadDefinitionFromCode(source.code)
        : loadDefinition(source.artifactUrl);
    loading
      .then((element) => {
        if (current) setLoaded({ key, element });
      })
      .catch((error: unknown) =>
        post({ type: 'feathery-element:error', message: errorMessage(error) })
      );
    return () => {
      current = false;
    };
  }, [key]);

  useEffect(() => {
    const node = wrapper.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const { width, height } = node.getBoundingClientRect();
      post({ type: 'feathery-element:size', width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const live = request?.mode === 'live';
  return (
    <div ref={wrapper}>
      {request && loaded?.key === key && (
        <ElementHost
          element={loaded.element}
          instance={request.instance}
          mode={request.mode}
          value={value}
          field={request.field}
          dataSources={request.dataSources}
          onChange={(next) => {
            if (!live) return;
            setValue(next);
            post({ type: 'feathery-element:value', value: next });
          }}
          onEmit={(event, payload) =>
            post({ type: 'feathery-element:event', event, payload })
          }
          onError={(error) =>
            post({ type: 'feathery-element:error', message: error.message })
          }
        />
      )}
    </div>
  );
}

/** The frame-side app of the dashboard's sandboxed element page. */
export function mountElementFrame(root: HTMLElement): void {
  createRoot(root).render(<ElementFrame />);
}
