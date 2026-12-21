import React, {
  PropsWithChildren,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react';
import { createPortal } from 'react-dom';
import { featheryDoc, featheryWindow } from '../../../utils/browser';
import QRCode from './QRCode';
import { registerPhoneCapture } from '../../../utils/phoneCaptureFlush';
import {
  closeAndCollect,
  doneAction,
  endedLabel,
  isGone,
  isLiveStatus,
  keepWaitingForPhone,
  PHONE_CAPTURE_DONE_WAIT_MS,
  PHONE_CAPTURE_POLL_FAILURES_TO_WARN,
  PHONE_CAPTURE_REQUEST_TIMEOUT_MS,
  PHONE_CAPTURE_SUBMIT_REQUEST_TIMEOUT_MS,
  PhoneCaptureFile,
  PhoneCaptureLink,
  PhoneCaptureState,
  pollDelayMs,
  receivedLabel,
  receivingLabel,
  RetiredLinks,
  shouldAutoClose,
  takeNewFiles,
  waitingLabel,
  withTimeout
} from './phoneCapture';

type Phase = 'starting' | 'ready' | 'ended' | 'error';

// The code carries its own quiet zone, so the frame around it stays thin. The
// code takes whole pixels per module, so it can come out a little smaller.
const QR_SIZE = 204;
const QR_FRAME_PADDING = 4;
const QR_FRAME_BORDER = 1;
const QR_FRAME_SIZE = QR_SIZE + 2 * (QR_FRAME_PADDING + QR_FRAME_BORDER);
const INK = '#1f2430';
const MUTED = '#5b6170';
const GREEN = '#16a34a';
const ERROR = '#b42318';

const pulse = {
  '@keyframes feathery-phone-pulse': {
    '0%': { boxShadow: '0 0 0 0 rgba(91, 97, 112, 0.45)' },
    '70%': { boxShadow: '0 0 0 8px rgba(91, 97, 112, 0)' },
    '100%': { boxShadow: '0 0 0 0 rgba(91, 97, 112, 0)' }
  }
};

const fadeIn = {
  '@keyframes feathery-phone-in': {
    from: { opacity: 0, transform: 'translateY(4px)' },
    to: { opacity: 1, transform: 'none' }
  }
};

const textButton = {
  background: 'none',
  border: 'none',
  padding: 0,
  color: MUTED,
  font: 'inherit',
  fontSize: '13px',
  textDecoration: 'underline',
  cursor: 'pointer'
};

const BACKDROP_STYLE =
  'position:fixed;z-index:2147483000;top:0;left:0;width:100vw;height:100vh;' +
  'overflow-y:auto;display:flex;background-color:rgba(0, 0, 0, 0.4);' +
  'backdrop-filter:blur(2px);';

// The panel lives in a portal, but React still bubbles its events to the
// field's ancestors: the dropzone, container click actions and form keys
const stopDrag = (event: React.DragEvent) => {
  event.preventDefault();
  event.stopPropagation();
};
const preventNativeDrop = (event: Event) => event.preventDefault();

/**
 * The panel's own layer above everything. It never shares the form modal root,
 * since a popup form lives in that root and removing it would remove the form.
 * The padding around the dialog counts as backdrop.
 */
function PhoneCapturePortal({
  onBackdrop,
  onEscape,
  children
}: PropsWithChildren<{ onBackdrop: () => void; onEscape: () => void }>) {
  // Made up front so the dialog is in the page before its effects run
  const [root] = useState(() => {
    const el = featheryDoc().createElement('div');
    el.style.cssText = BACKDROP_STYLE;
    return el;
  });
  const onBackdropRef = useRef(onBackdrop);
  onBackdropRef.current = onBackdrop;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  // A drag that starts in the dialog and ends on the backdrop isn't a click,
  // so each closes only when the press also started on it
  const pressedRoot = useRef(false);
  const pressedPadding = useRef(false);

  useLayoutEffect(() => {
    const doc = featheryDoc();
    const onMouseDown = (event: MouseEvent) => {
      pressedRoot.current = event.target === root;
    };
    const onClick = (event: MouseEvent) => {
      if (event.target === root && pressedRoot.current) onBackdropRef.current();
    };
    root.addEventListener('mousedown', onMouseDown);
    root.addEventListener('click', onClick);
    // A file dropped beside the dialog would otherwise open in the tab
    root.addEventListener('dragover', preventNativeDrop);
    root.addEventListener('drop', preventNativeDrop);
    doc.body.appendChild(root);
    const overflow = doc.body.style.overflow;
    doc.body.style.overflow = 'hidden';
    return () => {
      root.removeEventListener('mousedown', onMouseDown);
      root.removeEventListener('click', onClick);
      root.removeEventListener('dragover', preventNativeDrop);
      root.removeEventListener('drop', preventNativeDrop);
      root.remove();
      doc.body.style.overflow = overflow;
    };
  }, [root]);

  return createPortal(
    <div
      css={{ margin: 'auto', padding: '32px' }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget && pressedPadding.current)
          onBackdropRef.current();
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
        pressedPadding.current = event.target === event.currentTarget;
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') onEscapeRef.current();
      }}
      onDragOver={stopDrag}
      onDrop={stopDrag}
    >
      {children}
    </div>,
    root
  );
}

type CloseMode = 'user' | 'submit' | 'unmount';

// Longest a close waits on replaced codes closing; any still open fail it. A
// submit waits less, so the current link's close still fits its budget.
const RETIRE_WAIT_MS = 5000;
const SUBMIT_RETIRE_WAIT_MS = 1500;
// A user close against a hung server can run ~35s; offer Close anyway by then
const SLOW_CLOSE_MS = 8000;

export type PhoneCaptureModalProps = {
  client: any;
  servar: any;
  fontFamily?: string;
  onFiles: (files: PhoneCaptureFile[]) => void;
  /**
   * Called exactly once, however the panel closes. `silent` is set unless the
   * user closed it (a submit flush or unmount), so no change logic runs.
   */
  onClose: (receivedAny: boolean, silent: boolean) => void;
};

export default function PhoneCaptureModal({
  client,
  servar,
  fontFamily,
  onFiles,
  onClose
}: PhoneCaptureModalProps) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [endedStatus, setEndedStatus] = useState<string>();
  const [link, setLink] = useState<PhoneCaptureLink | null>(null);
  const [opened, setOpened] = useState(false);
  const [receiving, setReceiving] = useState(0);
  // When Done started waiting on files the phone is still sending
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const [received, setReceived] = useState<PhoneCaptureFile[]>([]);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);
  const [closeSlow, setCloseSlow] = useState(false);
  const [pollTrouble, setPollTrouble] = useState(false);
  const seen = useRef(new Set<string>());
  const token = useRef<string | null>(null);
  // Each mint gets a number, so a slower earlier one is ignored and retired
  const mintSeq = useRef(0);
  const closingRef = useRef(false);
  // Set once the phone's Done has closed the panel, so a failed close isn't
  // retried on every poll
  const phoneClosed = useRef(false);
  // Set once onClose has run, so no path can close the panel twice
  const done = useRef(false);
  // Whether the finished panel's files were all collected (or let go by choice)
  const collected = useRef(false);
  const closeInFlight = useRef<Promise<boolean> | null>(null);
  const silentClose = useRef(false);
  const unregister = useRef<() => void>(() => {});
  const doneButton = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  const multiple = !!servar.metadata?.multiple;
  // Read on each request, since the user can add or remove files meanwhile
  const reservedRef = useRef((): number | undefined =>
    client.phoneCaptureReserved?.(servar.key, multiple)
  );
  // Both are form-level, so they still work after this panel unmounts
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const receivingRef = useRef(receiving);
  receivingRef.current = receiving;
  const waitingRef = useRef(waitingSince);
  waitingRef.current = waitingSince;

  const deliver = useCallback(
    (files?: PhoneCaptureFile[]) => {
      const fresh = takeNewFiles(files, seen.current);
      if (!fresh.length) return;
      onFilesRef.current(fresh);
      if (live.current)
        setReceived((prev) =>
          multiple ? [...prev, ...fresh] : fresh.slice(-1)
        );
    },
    [multiple]
  );
  const deliverRef = useRef(deliver);
  deliverRef.current = deliver;
  // Replaced codes, which may still hand over a file until their close lands
  const [retired] = useState(
    () => new RetiredLinks(client, (files) => deliverRef.current(files))
  );

  // Close a code no longer shown, adding any file it took before it stopped
  const retire = useCallback(
    (previous: string, keepalive = false) => {
      retired.retire(previous, keepalive ? { keepalive } : {});
    },
    [retired]
  );

  const finishOnce = useCallback((silent: boolean, allCollected: boolean) => {
    if (done.current) return;
    done.current = true;
    collected.current = allCollected;
    // A mint still in flight is retired when it lands
    mintSeq.current++;
    unregister.current();
    onCloseRef.current(seen.current.size > 0, silent);
  }, []);

  const start = useCallback(async () => {
    if (done.current || closingRef.current) return;
    const seq = ++mintSeq.current;
    setPhase('starting');
    setOpened(false);
    setReceiving(0);
    setCopyFailed(false);
    setCloseFailed(false);
    setPollTrouble(false);
    // The new code's phone can close the panel with its own Done
    phoneClosed.current = false;
    // A replaced code may have taken a file right before it stopped
    const previous = token.current;
    token.current = null;
    if (previous) retire(previous);
    try {
      const minted = await client.startPhoneCapture(servar.key, {
        reserved: reservedRef.current()
      });
      if (seq !== mintSeq.current) {
        if (minted?.token)
          client.closePhoneCapture(minted.token).catch(() => {});
        return;
      }
      if (!minted?.token) throw new Error('No link');
      token.current = minted.token;
      setLink(minted);
      setPhase('ready');
    } catch {
      if (seq === mintSeq.current) setPhase('error');
    }
  }, [client, servar.key, retire]);

  /**
   * Close the link and add every file it sent. Concurrent requests share one
   * attempt. A failure keeps the panel open with its error, except on unmount
   * where there's nothing left to show it in. Resolves true only when the link
   * was closed and its files added.
   */
  const requestClose = useCallback(
    (mode: CloseMode): Promise<boolean> => {
      if (done.current) return Promise.resolve(collected.current);
      // A submit or unmount joining a user's close still keeps it silent
      if (mode !== 'user') silentClose.current = true;
      if (closeInFlight.current) return closeInFlight.current;
      const run = async (): Promise<boolean> => {
        closingRef.current = true;
        if (live.current) {
          setClosing(true);
          setCloseFailed(false);
          setWaitingSince(null);
        }
        // Shorter requests while a submit waits, so a retry fits its budget
        const timeoutMs =
          mode === 'submit'
            ? PHONE_CAPTURE_SUBMIT_REQUEST_TIMEOUT_MS
            : PHONE_CAPTURE_REQUEST_TIMEOUT_MS;
        // A replaced code that can still hand over a file must close first,
        // or it could add one after the submit read the field
        let closed = await retired.settle(
          mode === 'submit' ? SUBMIT_RETIRE_WAIT_MS : RETIRE_WAIT_MS,
          { timeoutMs }
        );
        const current = token.current;
        if (current && (closed || mode === 'unmount' || !live.current)) {
          const result = await closeAndCollect(client, current, { timeoutMs });
          if (result) deliver(result.files);
          // Polled files are added, but the link is still live and could
          // take more that the next submit would delete
          const currentClosed = !!result?.closed;
          if (currentClosed && token.current === current) token.current = null;
          closed = closed && currentClosed;
        }
        if (closed || mode === 'unmount' || !live.current) {
          if (!closed && token.current) {
            client.closePhoneCapture(token.current).catch(() => {});
            token.current = null;
          }
          // Last tries for replaced codes; their files still reach the field
          if (!closed) retired.retryAll().catch(() => {});
          finishOnce(silentClose.current, closed);
          return closed;
        }
        closingRef.current = false;
        silentClose.current = false;
        setClosing(false);
        setCloseFailed(true);
        return false;
      };
      const attempt = run().finally(() => {
        closeInFlight.current = null;
      });
      closeInFlight.current = attempt;
      return attempt;
    },
    [client, deliver, finishOnce, retired]
  );
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // After a failed or stalled close: retire the link and go without collecting
  const closeAnyway = () => {
    if (closeInFlight.current && !closeSlow) return;
    const current = token.current;
    token.current = null;
    if (current) client.closePhoneCapture(current).catch(() => {});
    retired.retryAll().catch(() => {});
    // Unregisters the flush too, so the next submit isn't held up by this
    finishOnce(false, true);
  };

  useEffect(() => {
    live.current = true;
    // A step submit collects this panel's files before it reads the field
    unregister.current = registerPhoneCapture(servar.key, () =>
      requestCloseRef.current('submit')
    );
    start();
    return () => {
      live.current = false;
      // StrictMode remounts straight away; only a real unmount closes. That
      // happens when a hide rule or step change removes the field, and still
      // adds whatever the phone sent.
      Promise.resolve().then(() => {
        if (!live.current) requestCloseRef.current('unmount');
      });
    };
  }, []);

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => {
      // Only the user's own close; a submit's has its own deadline
      if (!silentClose.current) setCloseSlow(true);
    }, SLOW_CLOSE_MS);
    return () => {
      clearTimeout(timer);
      setCloseSlow(false);
    };
  }, [closing]);

  // Keyboard users start inside the panel
  useEffect(() => {
    doneButton.current?.focus();
  }, []);

  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      const current = token.current;
      if (!current || done.current || closingRef.current) return;
      if (!event.persisted) {
        // Closing the tab skips unmount, so retire the code as the page goes
        client.closePhoneCapture(current, { keepalive: true }).catch(() => {});
        return;
      }
      // Kept in the back/forward cache: retire the code and stop polling,
      // then show a fresh one if the page comes back
      token.current = null;
      mintSeq.current++;
      retire(current, true);
      if (live.current) {
        setLink(null);
        setPhase('starting');
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && live.current && !done.current) start();
    };
    const win = featheryWindow();
    win.addEventListener('pagehide', onPageHide);
    win.addEventListener('pageshow', onPageShow);
    return () => {
      win.removeEventListener('pagehide', onPageHide);
      win.removeEventListener('pageshow', onPageShow);
    };
  }, [client, retire, start]);

  useEffect(() => {
    if (phase !== 'ready' || !link) return;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One poll at a time: the next is scheduled only once this one settles
    const schedule = () => {
      if (!stopped) timer = setTimeout(tick, pollDelayMs(failures));
    };
    const tick = async () => {
      if (stopped) return;
      if (featheryDoc().hidden || closingRef.current) return schedule();
      let state: PhoneCaptureState | undefined;
      let gone = false;
      try {
        state = await withTimeout(
          client.pollPhoneCapture(link.token, {
            reserved: reservedRef.current()
          }),
          PHONE_CAPTURE_REQUEST_TIMEOUT_MS
        );
      } catch (error) {
        gone = isGone(error);
      }
      if (stopped) return;
      if (closingRef.current) return schedule();
      if (gone) {
        // The server forgot the link, so polling it again can't recover
        setEndedStatus('expired');
        setPhase('ended');
        return;
      }
      if (!state) {
        // A failed, timed out or unanswered poll backs off before retrying
        failures++;
        if (failures >= PHONE_CAPTURE_POLL_FAILURES_TO_WARN)
          setPollTrouble(true);
        return schedule();
      }
      failures = 0;
      setPollTrouble(false);
      setOpened(!!state.opened);
      setReceiving(state.receiving ?? 0);
      deliver(state.files);
      // The phone is finished, so close as the Done button here would
      if (shouldAutoClose(state, phoneClosed.current)) {
        phoneClosed.current = true;
        requestCloseRef.current('user');
      } else if (!isLiveStatus(state.status)) {
        setEndedStatus(state.status);
        setPhase('ended');
        return;
      }
      schedule();
    };
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [phase, link, deliver]);

  // Done's wait ends once the phone's files are in, the code stops, or time's up
  useEffect(() => {
    if (waitingSince === null) return;
    const now = Date.now();
    if (
      phase !== 'ready' ||
      !keepWaitingForPhone(receiving, waitingSince, now)
    ) {
      requestCloseRef.current('user');
      return;
    }
    const timer = setTimeout(
      () => requestCloseRef.current('user'),
      waitingSince + PHONE_CAPTURE_DONE_WAIT_MS - now
    );
    return () => clearTimeout(timer);
  }, [waitingSince, receiving, phase]);

  const finish = useCallback(() => {
    if (closeInFlight.current || done.current) return;
    if (
      doneAction(receivingRef.current, waitingRef.current !== null) === 'wait'
    )
      setWaitingSince(Date.now());
    else requestClose('user');
  }, [requestClose]);

  useEffect(() => {
    // Focus inside the panel handles Escape there; this covers focus outside
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
    };
    const doc = featheryDoc();
    doc.addEventListener('keydown', onKeyDown);
    return () => doc.removeEventListener('keydown', onKeyDown);
  }, [finish]);

  const copyLink = async () => {
    if (!link) return;
    try {
      await featheryWindow().navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => {
        if (live.current) setCopied(false);
      }, 2000);
    } catch {
      // Clipboard is often blocked inside iframes, so show the link to copy
      setCopyFailed(true);
    }
  };

  let status;
  if (waitingSince !== null) {
    status = { color: GREEN, text: waitingLabel(receiving), pulse: true };
  } else if (receiving > 0) {
    status = { color: GREEN, text: receivingLabel(receiving), pulse: true };
  } else if (received.length) {
    status = { color: GREEN, text: receivedLabel(received.length) };
  } else if (opened) {
    status = { color: GREEN, text: 'Phone connected' };
  } else {
    status = { color: MUTED, text: 'Waiting for your phone…', pulse: true };
  }

  return (
    <PhoneCapturePortal onBackdrop={finish} onEscape={finish}>
      <div
        role='dialog'
        aria-modal='true'
        aria-label='Upload from your phone'
        css={{
          ...fadeIn,
          width: '360px',
          maxWidth: 'calc(100vw - 64px)',
          boxSizing: 'border-box',
          padding: '28px',
          borderRadius: '16px',
          background: '#fff',
          color: INK,
          boxShadow: '0 24px 64px rgba(15, 18, 28, 0.28)',
          fontFamily,
          textAlign: 'center',
          fontSize: '14px',
          lineHeight: 1.45,
          animation: 'feathery-phone-in 160ms ease-out'
        }}
      >
        <div css={{ fontSize: '18px', fontWeight: 600 }}>
          Upload from your phone
        </div>
        <div css={{ color: MUTED, marginTop: '6px' }}>
          Scan with your phone&apos;s camera to take photos or choose files.
          They&apos;ll appear here as soon as they&apos;re sent.
        </div>

        <div
          css={{
            margin: '20px auto 12px',
            width: `${QR_FRAME_SIZE}px`,
            height: `${QR_FRAME_SIZE}px`,
            boxSizing: 'border-box',
            padding: `${QR_FRAME_PADDING}px`,
            borderRadius: '14px',
            border: `${QR_FRAME_BORDER}px solid #e6e8ee`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: INK
          }}
        >
          {phase === 'ready' && link && (
            <QRCode value={link.url} size={QR_SIZE} />
          )}
          {phase === 'starting' && (
            <div css={{ color: MUTED }}>Creating your code…</div>
          )}
          {(phase === 'ended' || phase === 'error') && (
            <div css={{ padding: '0 10px' }}>
              <div css={{ fontWeight: 600 }}>
                {phase === 'ended'
                  ? endedLabel(endedStatus)
                  : "Couldn't create a code"}
              </div>
              {/* Clicking swaps this for the starting state, so it can't mint twice */}
              <button
                type='button'
                onClick={start}
                css={{ ...textButton, color: INK, marginTop: '8px' }}
              >
                {phase === 'ended' ? 'Show a new code' : 'Try again'}
              </button>
            </div>
          )}
        </div>

        {phase === 'ready' && (
          <div>
            <div
              aria-live='polite'
              css={{
                marginTop: '4px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 12px',
                borderRadius: '999px',
                background: '#f3f4f7',
                color: status.color,
                fontWeight: 500
              }}
            >
              <span
                css={{
                  ...pulse,
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: status.color,
                  animation: status.pulse
                    ? 'feathery-phone-pulse 1.6s infinite'
                    : 'none'
                }}
              />
              {status.text}
            </div>
            {opened && waitingSince === null && !closing && (
              <div css={{ marginTop: '10px', fontSize: '13px', color: MUTED }}>
                Not your phone?{' '}
                {/* Like the ended state's: retires the old link, keeping its late files */}
                <button type='button' onClick={start} css={textButton}>
                  Show a new code
                </button>
              </div>
            )}
          </div>
        )}

        {received.length > 0 && (
          <ul
            css={{
              listStyle: 'none',
              margin: '14px 0 0',
              padding: 0,
              maxHeight: '120px',
              overflowY: 'auto',
              textAlign: 'left'
            }}
          >
            {received.map((file) => (
              <li
                key={file.path}
                css={{
                  ...fadeIn,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '4px 0',
                  animation: 'feathery-phone-in 200ms ease-out'
                }}
              >
                <svg width='14' height='14' viewBox='0 0 24 24' aria-hidden>
                  <path
                    d='M5 12.5l4.5 4.5L19 7.5'
                    fill='none'
                    stroke={GREEN}
                    strokeWidth='2.5'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                  />
                </svg>
                <span
                  css={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {file.name}
                </span>
              </li>
            ))}
          </ul>
        )}

        {pollTrouble && !closeFailed && (
          <div css={{ marginTop: '16px', color: MUTED, fontSize: '13px' }}>
            Having trouble reaching the server…
          </div>
        )}
        {closeFailed && (
          <div css={{ marginTop: '16px', color: ERROR, fontSize: '13px' }}>
            Couldn&apos;t reach the server. Check your connection and try again.
          </div>
        )}
        <button
          ref={doneButton}
          type='button'
          onClick={finish}
          disabled={closing}
          css={{
            marginTop: closeFailed ? '10px' : '22px',
            width: '100%',
            height: '44px',
            border: 'none',
            borderRadius: '10px',
            background: INK,
            color: '#fff',
            font: 'inherit',
            fontWeight: 600,
            cursor: closing ? 'default' : 'pointer',
            opacity: closing ? 0.7 : 1
          }}
        >
          Done
        </button>
        {((closeFailed && !closing) || closeSlow) && (
          <div css={{ marginTop: '12px', fontSize: '13px', color: MUTED }}>
            <button type='button' onClick={closeAnyway} css={textButton}>
              Close anyway
            </button>
            <div css={{ marginTop: '4px' }}>
              Files sent from your phone after this may not be added.
            </div>
          </div>
        )}
        {phase === 'ready' && (
          <button
            type='button'
            onClick={copyLink}
            css={{ ...textButton, marginTop: '14px' }}
          >
            {copied ? 'Link copied' : 'Copy link instead'}
          </button>
        )}
        {phase === 'ready' && link && copyFailed && (
          <div
            css={{
              marginTop: '8px',
              fontSize: '13px',
              userSelect: 'all',
              wordBreak: 'break-all'
            }}
          >
            {link.url}
          </div>
        )}
      </div>
    </PhoneCapturePortal>
  );
}
