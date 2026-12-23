import { featheryWindow } from './browser';
import { isInteractionDetected } from './interactionState';

/**
 * Completing the form is refused while the user still has answers queued, or
 * answers the server rejected that were not submitted again, because the
 * server would act on the submission without them.
 */
export class AnswersPendingError extends Error {
  constructor(
    message = 'Some answers are still being saved. Please try again.'
  ) {
    super(message);
    this.name = 'AnswersPendingError';
    Object.setPrototypeOf(this, AnswersPendingError.prototype);
  }
}

/**
 * runOrSaveRequest resolves with this when a write fails after a newer write to
 * the same step snapshot or file field has landed. Nothing was lost, so the
 * caller keeps the newer write's outcome.
 */
export const SUPERSEDED_WRITE = Symbol('superseded write');

const beforeUnloadEventHandler = (event: any) => {
  // allow navigation if user has not interacted with form
  if (!isInteractionDetected()) return;

  event.preventDefault();
  // Support legacy browsers, e.g. Chrome/Edge < 119
  event.returnValue = true;
};

let unloadCounter = 0;

export const trackUnload = () => {
  if (unloadCounter === 0)
    featheryWindow().addEventListener('beforeunload', beforeUnloadEventHandler);
  unloadCounter++;
};

export const untrackUnload = (force = false) => {
  unloadCounter = force ? 0 : unloadCounter - 1;
  if (unloadCounter === 0)
    featheryWindow().removeEventListener(
      'beforeunload',
      beforeUnloadEventHandler
    );
};
