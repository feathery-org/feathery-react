import { useCallback, useEffect, useRef, useState } from 'react';

type CommitWaiter = {
  request: number;
  resolve: (isMounted: boolean) => void;
};

/**
 * Lets code called from outside a render wait until React has committed the
 * state updates made so far, so it can read what they rendered to instead of
 * the render it was created in. The wait answers false when the component
 * unmounts first, since no commit will follow.
 */
export function useNextCommit(): () => Promise<boolean> {
  // The wait queues an update of its own behind the ones already pending, so
  // the commit that carries it carries them too.
  const [committedRequest, setRequest] = useState(0);
  const lastRequest = useRef(0);
  const waiters = useRef<CommitWaiter[]>([]);
  const isMounted = useRef(false);

  useEffect(() => {
    const reached = waiters.current.filter(
      (waiter) => waiter.request <= committedRequest
    );
    waiters.current = waiters.current.filter(
      (waiter) => waiter.request > committedRequest
    );
    reached.forEach((waiter) => waiter.resolve(true));
  }, [committedRequest]);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      waiters.current.splice(0).forEach((waiter) => waiter.resolve(false));
    };
  }, []);

  return useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        if (!isMounted.current) {
          resolve(false);
          return;
        }
        lastRequest.current += 1;
        waiters.current.push({ request: lastRequest.current, resolve });
        setRequest(lastRequest.current);
      }),
    []
  );
}
