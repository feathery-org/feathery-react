import { useEffect } from 'react';
import { featheryWindow, runningInClient } from './browser';
import type {
  OfflineRequestHandler,
  RequestOptions
} from './offlineRequestHandler';

export type { RequestOptions };

/**
 * Lightweight proxy around OfflineRequestHandler (66 KB IndexedDB queue).
 * Keeps IndexedDB serialization/replay code completely out of the initial
 * bootstrap & renderer bundles until a write, replay, or online event runs.
 */
export class OfflineQueueProxy {
  private formKey: string;
  private errorCallback: (message: string) => void;
  private instance: OfflineRequestHandler | null = null;
  private loadPromise: Promise<OfflineRequestHandler> | null = null;

  constructor(formKey: string, errorCallback: (message: string) => void) {
    this.formKey = formKey;
    this.errorCallback = errorCallback;
  }

  private getInstance(): Promise<OfflineRequestHandler> {
    if (this.instance) return Promise.resolve(this.instance);
    if (!this.loadPromise) {
      this.loadPromise = import('./offlineRequestHandler').then(
        ({ OfflineRequestHandler: Handler }) => {
          const handler = new Handler(this.formKey, this.errorCallback);
          // Forward internal delay & saveRequest calls back through the proxy
          // ONLY when a test has spied/overridden them on the proxy instance,
          // avoiding infinite recursion into the default proxy forwarders.
          const realDelay = (handler as any).delay.bind(handler);
          (handler as any).delay = (ms: number) =>
            this.delay !== OfflineQueueProxy.prototype.delay
              ? this.delay(ms)
              : realDelay(ms);
          const realSaveRequest = (handler as any).saveRequest.bind(handler);
          (handler as any).saveRequest = (...args: any[]) =>
            this.saveRequest !== OfflineQueueProxy.prototype.saveRequest
              ? (this as any).saveRequest(...args)
              : realSaveRequest(...args);
          this.instance = handler;
          return handler;
        }
      );
    }
    return this.loadPromise;
  }

  hasRecoveredWrite(error: unknown): boolean {
    return this.instance ? this.instance.hasRecoveredWrite(error) : false;
  }

  delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async runOrSaveRequest(
    requestFn: () => Promise<any>,
    url: string,
    options: RequestOptions,
    type?: string,
    stepKey?: string,
    metadata?: { fieldKey?: string; requireAcknowledgement?: boolean },
    onQueued?: () => void
  ): Promise<any> {
    const handler = await this.getInstance();
    return (handler as any).runOrSaveRequest(
      requestFn,
      url,
      options,
      type || '',
      stepKey,
      metadata,
      onQueued
    );
  }

  async replayRequests(options?: any): Promise<any> {
    const handler = await this.getInstance();
    return handler.replayRequests(options);
  }

  async saveRequest(...args: any[]): Promise<any> {
    const handler = await this.getInstance();
    return (handler as any).saveRequest(...args);
  }

  async dbHasRequest(...args: any[]): Promise<boolean> {
    const handler = await this.getInstance();
    return (handler as any).dbHasRequest(...args);
  }

  async hasRejectedFileWrite(
    stepKey: string,
    fieldKey: string
  ): Promise<boolean> {
    const handler = await this.getInstance();
    return (handler as any).hasRejectedFileWrite(stepKey, fieldKey);
  }

  async openDatabase(): Promise<any> {
    const handler = await this.getInstance();
    return (handler as any).openDatabase();
  }

  async resetRetryAttemptsByUrl(url: string, options?: any): Promise<void> {
    const handler = await this.getInstance();
    return (handler as any).resetRetryAttemptsByUrl(url, options);
  }

  async resetAnswerWriteRetries(...args: any[]): Promise<void> {
    const handler = await this.getInstance();
    return (handler as any).resetAnswerWriteRetries(...args);
  }

  async onlineAndReplayed(...args: any[]): Promise<any> {
    const handler = await this.getInstance();
    return (handler as any).onlineAndReplayed(...args);
  }
}

export async function verifyConnectivityLazy(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine) return true;
  const { verifyConnectivity } = await import('./offlineRequestHandler');
  return verifyConnectivity();
}

/**
 * Defers loading the IndexedDB offline replay queue until idle / online events
 * so initial form boot and first paint never wait on offline infrastructure.
 */
export function useOfflineRequestHandlerLazy(client: any) {
  useEffect(() => {
    if (!runningInClient() || !client) return;

    let cancelled = false;
    const handleOnline = () => {
      if (cancelled) return;
      client.offlineRequestHandler?.replayRequests?.().catch((error: any) => {
        console.warn('Error replaying saved answers', error);
      });
    };

    const win = featheryWindow();
    let idleId: any = null;
    const useIdle = typeof win.requestIdleCallback === 'function';
    if (useIdle) {
      idleId = win.requestIdleCallback(handleOnline, { timeout: 2000 });
    } else {
      idleId = setTimeout(handleOnline, 0);
    }

    win.addEventListener?.('online', handleOnline);
    return () => {
      cancelled = true;
      if (useIdle && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      } else {
        clearTimeout(idleId);
      }
      win.removeEventListener?.('online', handleOnline);
    };
  }, [client]);
}
