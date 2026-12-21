import React, {
  ComponentType,
  lazy,
  LazyExoticComponent,
  Suspense,
  useEffect,
  useRef,
  useState
} from 'react';
import { useThumbnailData } from '../../../utils/image';
import { isEmptyArray, justRemove, toList } from '../../../utils/array';
import {
  CloseIcon,
  DownloadIcon,
  FileUploadIcon
} from '../../components/icons';
import { hasIconGlyph, IconGlyph } from '../../components/icons/iconGlyph';
import { imgMaxSizeStyles } from '../../styles';
import { FORM_Z_INDEX } from '../../../utils/styles';
import { hasLiveFileWrite } from '../../../utils/pendingFileWrites';
import {
  downloadFile,
  featheryWindow,
  iosScrollOnFocus
} from '../../../utils/browser';
import {
  fileSizeLimitFor,
  NUM_FILES_LIMIT,
  resolveAllowedFileTypes,
  validateFileSizes,
  validateFileTypes
} from './validation';
import {
  appendsPickedFiles,
  offersPhoneCapture,
  PHONE_CAPTURE_MEDIA,
  PhoneCaptureFile
} from './phoneCapture';
import type { PhoneCaptureModalProps } from './PhoneCaptureModal';

type PhoneCaptureComponent = ComponentType<
  PhoneCaptureModalProps & { onUnavailable?: () => void }
>;

const PHONE_CAPTURE_UNAVAILABLE_ERROR =
  "Couldn't open phone upload. Check your connection and try again.";
const PHONE_CAPTURE_UPLOAD_PENDING_ERROR =
  'Finish the upload in progress first.';
const TOO_MANY_FILES_ERROR = `Too many files; the limit is ${NUM_FILES_LIMIT}.`;

// Only forms that open the panel load it. A chunk that fails to load closes
// the panel instead of throwing past the form, and the next open retries it.
let phoneCaptureModal: LazyExoticComponent<PhoneCaptureComponent> | null = null;
function loadPhoneCaptureModal() {
  if (!phoneCaptureModal) {
    phoneCaptureModal = lazy(() =>
      import(
        /* webpackChunkName: "PhoneCaptureModal" */ './PhoneCaptureModal'
      ).catch(() => {
        phoneCaptureModal = null;
        return { default: PhoneCaptureUnavailable };
      })
    );
  }
  return phoneCaptureModal;
}

function PhoneCaptureUnavailable({
  onClose,
  onUnavailable
}: {
  onClose: (receivedAny: boolean, silent: boolean) => void;
  onUnavailable?: () => void;
}) {
  // StrictMode runs the effect twice; close and report once
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    onClose(false, false);
    onUnavailable?.();
  }, []);
  return <></>;
}

function FileUploadField({
  element,
  responsiveStyles,
  required = false,
  disabled = false,
  editMode,
  onChange: customOnChange = () => {},
  initialFiles = [],
  elementProps = {},
  errorAttributes = {},
  phoneCaptureClient,
  onPhoneFiles = () => {},
  onPhoneCaptureClose = () => {},
  setFieldError = () => {},
  isActionRunning = () => false,
  hasPhoneFiles = () => false,
  children
}: any) {
  const servar = element.servar;
  const showLabel = servar.name !== '';
  const isMultiple = servar.metadata.multiple;
  const fileInput = useRef<HTMLInputElement>(null);
  const phoneButton = useRef<HTMLButtonElement>(null);
  // Set while the pending-upload check runs, so a double click opens once
  const checkingPhoneCapture = useRef(false);

  const [rawFiles, setRawFiles] = useState<Promise<File>[]>([]);
  const [hoverDownload, setHoverDownload] = useState(-1);
  const [failedThumbnails, setFailedThumbnails] = useState<Set<number>>(
    new Set()
  );
  // Picked when the panel opens, so a retry after a failed load is per open
  const [PhoneCaptureModal, setPhoneCaptureModal] =
    useState<PhoneCaptureComponent | null>(null);
  // The panel renders outside the form, so it borrows the field's font
  const [phoneCaptureFont, setPhoneCaptureFont] = useState<string>();
  // The device is checked once; the field settings on every render, so the
  // builder shows the button as soon as the option is turned on
  const [pointerQuery] = useState(() => {
    const win = featheryWindow();
    return win?.matchMedia?.(PHONE_CAPTURE_MEDIA) ?? null;
  });
  const phoneCaptureOffered = offersPhoneCapture(
    servar,
    pointerQuery ? () => pointerQuery : undefined
  );

  useEffect(() => {
    // Prevent infinite loop of setting a new empty array as the value
    if (isEmptyArray(rawFiles) && isEmptyArray(initialFiles)) return;
    // Normalize placeholders like [null] to an empty list
    setRawFiles(toList(initialFiles).filter(Boolean));
  }, [initialFiles]);

  // Reset failed thumbnails when file list changes
  useEffect(() => {
    setFailedThumbnails(new Set());
  }, [rawFiles.length]);

  // Thumbnails derived from current files; rawFiles is normalized to exclude nulls
  const thumbnailData = useThumbnailData(rawFiles);
  const hasFiles = rawFiles.length > 0;
  const allowMoreFiles = isMultiple || !hasFiles;
  const hidePreview = element.styles.hide_file_preview;
  // Shown wherever the dropzone is, and in the builder so its layout matches
  const showPhoneButton =
    phoneCaptureOffered &&
    !disabled &&
    (allowMoreFiles || hidePreview) &&
    (editMode || !!phoneCaptureClient);

  const openPhoneCapture = async () => {
    if (disabled || editMode || !phoneCaptureClient) return;
    if (checkingPhoneCapture.current) return;
    // A pending desktop upload names the files it keeps, so landing after the
    // phone's would delete them. A running action may be about to start one.
    let pending = !!isActionRunning();
    if (!pending) {
      checkingPhoneCapture.current = true;
      try {
        pending = !!(await phoneCaptureClient.hasPendingFileUpload?.(
          servar.key
        ));
      } catch {
        pending = true;
      } finally {
        checkingPhoneCapture.current = false;
      }
    }
    // A submit or action can start while the queue is read
    if (!pending) pending = !!isActionRunning() || hasLiveFileWrite(servar.key);
    if (pending) {
      setFieldError(PHONE_CAPTURE_UPLOAD_PENDING_ERROR);
      return;
    }
    const button = phoneButton.current;
    const win = featheryWindow();
    if (button && win?.getComputedStyle)
      setPhoneCaptureFont(win.getComputedStyle(button).fontFamily || undefined);
    setPhoneCaptureModal(() => loadPhoneCaptureModal());
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const { files } = e.dataTransfer;
    if (allowMoreFiles) handleFiles(files);
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && allowMoreFiles) handleFiles(files);
  };

  const onClick = () => {
    if (!allowMoreFiles && !hidePreview) return;
    if (disabled || editMode) return;
    fileInput.current?.click();
  };

  const allowedFileTypes = resolveAllowedFileTypes(servar);
  const fileSizeLimit = fileSizeLimitFor(servar);

  // When the user uploads files to the multi-file upload, we just append to the existing set
  // By default the input element would just replace all the uploaded files (we don't want that)
  const handleFiles = async (filelist: FileList) => {
    if (disabled) return;
    let files = Array.from(filelist);
    if (!isMultiple) {
      files = [files[0]];
    }

    try {
      if (
        files.some((file) => !file || !(file instanceof File) || file.size <= 0)
      ) {
        throw new Error('Some files are invalid');
      }

      validateFileTypes(files, allowedFileTypes);
      validateFileSizes(files, fileSizeLimit);

      // Phone files stay when a hidden preview would otherwise replace them
      const append = appendsPickedFiles(servar, hidePreview, hasPhoneFiles());
      const existingCount = append ? rawFiles.length : 0;
      // A field can already hold the limit or more, e.g. files from a phone
      const room = Math.max(0, NUM_FILES_LIMIT - existingCount);
      if (room === 0) throw new Error(TOO_MANY_FILES_ERROR);
      // Splice off the uploaded files past the upload limit
      if (files.length > room) files.splice(room);

      const uploadedFiles = files.map((file) => Promise.resolve(file));
      let newRawFiles, length;
      if (!append) {
        newRawFiles = uploadedFiles;
        length = 0;
      } else {
        newRawFiles = [...rawFiles, ...uploadedFiles];
        length = existingCount;
      }
      setRawFiles(newRawFiles);
      customOnChange(newRawFiles, length);
      fileInput.current?.setCustomValidity('');

      // Wipe the value of the upload element so we can upload multiple copies of the same file
      // If we didn't do this, then uploading the same file wouldn't re-trigger onChange
      if (fileInput.current) {
        fileInput.current.value = '';
      }
    } catch (error: any) {
      fileInput.current?.setCustomValidity(error.message);
      fileInput.current?.reportValidity();
    }
  };

  function onClear(index: any) {
    return () => {
      const newRawFiles = justRemove(rawFiles, index);
      setRawFiles(newRawFiles);
      customOnChange(newRawFiles, -1);
    };
  }

  const imgStyles = {
    ...imgMaxSizeStyles,
    ...responsiveStyles.getTarget('img')
  };
  let icon;
  if (hasIconGlyph(element.properties.icon_glyph)) {
    icon = (
      <span
        css={{
          display: 'inline-flex',
          alignItems: 'center',
          ...imgStyles,
          maxWidth: '100%'
        }}
      >
        <IconGlyph
          glyph={element.properties.icon_glyph}
          // Unset widths are emitted as a bare unit, so use the default icon size.
          size={
            Number.isFinite(parseFloat(imgStyles.width as any)) ? '100%' : 32
          }
        />
      </span>
    );
  } else if (element.properties.icon) {
    icon = (
      <img
        src={element.properties.icon}
        style={{ ...imgStyles, maxWidth: '100%', height: 'auto' }}
        alt=''
      />
    );
  } else {
    icon = (
      <FileUploadIcon
        width={
          imgStyles.width && imgStyles.width !== 'px'
            ? imgStyles.width
            : undefined
        }
        style={{ maxHeight: '100%' }}
      />
    );
  }

  return (
    <div
      css={{
        display: 'flex',
        flexWrap: 'wrap',
        position: 'relative',
        pointerEvents: editMode ? 'none' : 'auto',
        width: '100%',
        height: '100%',
        ...responsiveStyles.getTarget('fc')
      }}
      {...elementProps}
      onDragOver={handleDragOver}
      onDrop={disabled ? undefined : handleDrop}
    >
      {children}
      {!hidePreview &&
        thumbnailData.map(({ filename, thumbnail }, index) =>
          index < rawFiles.length ? (
            <div
              key={index}
              css={{
                position: 'relative',
                width: '100%',
                maxHeight: '100%',
                overflow: 'hidden',
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                boxSizing: 'border-box',
                ...(thumbnail
                  ? {}
                  : { paddingLeft: '20px', paddingRight: '20px' }),
                ...responsiveStyles.getTarget('field')
              }}
              onMouseEnter={() => setHoverDownload(index)}
              onMouseLeave={() => setHoverDownload(-1)}
            >
              {hoverDownload === index && (
                <div
                  css={{
                    position: 'absolute',
                    margin: 'auto',
                    left: 0,
                    right: 0,
                    top: 0,
                    bottom: 0,
                    width: '48px',
                    height: '48px',
                    borderRadius: '8px',
                    backgroundColor: '#3E414D80',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                  onClick={async () =>
                    downloadFile((await rawFiles[index]) as any)
                  }
                >
                  <DownloadIcon />
                </div>
              )}
              {thumbnail && !failedThumbnails.has(index) ? (
                <img
                  src={thumbnail}
                  onError={() =>
                    setFailedThumbnails((prev) => new Set(prev).add(index))
                  }
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain'
                  }}
                  alt={filename || ''}
                />
              ) : (
                <span
                  style={{
                    height: '100%',
                    width: '100%',
                    wordBreak: 'break-all',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    textAlign: 'center'
                  }}
                >
                  {filename || 'File'}
                </span>
              )}
              <div
                css={{
                  position: 'absolute',
                  top: '4px',
                  right: '4px',
                  color: 'white',
                  background: '#AAA',
                  height: '16px',
                  width: '16px',
                  borderRadius: '50%',
                  pointerEvents: disabled ? 'none' : 'auto',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
                  transition: '0.2s ease all',
                  '&:hover': { backgroundColor: '#BBB' }
                }}
                role='button'
                aria-label='Clear file'
                onClick={(event) => {
                  // Stop propagation so window doesn't open up to pick another file to upload
                  event.stopPropagation();
                  fileInput.current?.setCustomValidity('');
                  onClear(index)();
                }}
              >
                <CloseIcon fill='white' width={12} height={12} />
              </div>
            </div>
          ) : null
        )}
      {(allowMoreFiles || hidePreview) && (
        <div
          id={`${servar.key}-add`}
          role='button'
          tabIndex={disabled || editMode ? -1 : 0}
          aria-label={element.properties.aria_label || servar.name}
          aria-disabled={disabled || editMode || undefined}
          {...errorAttributes}
          onClick={onClick}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onClick();
            }
          }}
          css={{
            position: 'relative',
            pointerEvents: disabled ? 'none' : 'auto',
            cursor: 'pointer',
            maxHeight: '100%',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            flexDirection: 'column',
            overflow: 'hidden',
            boxSizing: 'border-box',
            width: '100%',
            ...responsiveStyles.getTarget('ac')
          }}
        >
          {icon}
          {showLabel && (
            <div css={responsiveStyles.getTarget('add')}>{servar.name}</div>
          )}
        </div>
      )}
      {showPhoneButton && (
        <button
          ref={phoneButton}
          type='button'
          disabled={editMode}
          onClick={openPhoneCapture}
          css={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            width: '100%',
            padding: '8px 0 0',
            background: 'none',
            border: 'none',
            color: 'inherit',
            font: 'inherit',
            fontSize: '13px',
            opacity: 0.75,
            cursor: 'pointer',
            transition: 'opacity 0.15s ease',
            '&:hover:not(:disabled)': { opacity: 1 }
          }}
        >
          <svg width='14' height='14' viewBox='0 0 24 24' aria-hidden>
            <rect
              x='6.5'
              y='2.5'
              width='11'
              height='19'
              rx='2.5'
              fill='none'
              stroke='currentColor'
              strokeWidth='1.8'
            />
            <path
              d='M10.5 18.5h3'
              stroke='currentColor'
              strokeWidth='1.8'
              strokeLinecap='round'
            />
          </svg>
          Upload from your phone
        </button>
      )}
      {PhoneCaptureModal && (
        <Suspense fallback={null}>
          <PhoneCaptureModal
            client={phoneCaptureClient}
            servar={servar}
            fontFamily={phoneCaptureFont}
            onFiles={(files: PhoneCaptureFile[]) => onPhoneFiles(files)}
            onClose={(receivedAny: boolean, silent: boolean) => {
              setPhoneCaptureModal(null);
              // Back where the user was, unless a submit is moving on
              if (!silent) phoneButton.current?.focus();
              onPhoneCaptureClose(receivedAny, silent);
            }}
            onUnavailable={() => setFieldError(PHONE_CAPTURE_UNAVAILABLE_ERROR)}
          />
        </Suspense>
      )}
      {/* Input component must be hidden, and it also remains empty since we track files in state here */}
      {/* Since the input is always empty, we have to check for existing data and ignore the required attribute */}
      {/* This input must always be rendered even if no files can be added so we can set field errors */}
      <input
        id={servar.key}
        name={servar.key}
        ref={fileInput}
        type='file'
        tabIndex={-1}
        onChange={handleChange}
        required={required && !hasFiles}
        accept={allowedFileTypes.join(',') || undefined}
        disabled={disabled}
        aria-label={element.properties.aria_label}
        {...errorAttributes}
        multiple={isMultiple}
        onFocus={iosScrollOnFocus}
        style={{
          position: 'absolute',
          pointerEvents: 'none',
          opacity: 0,
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          zIndex: FORM_Z_INDEX - 2
        }}
      />
    </div>
  );
}

export default FileUploadField;
