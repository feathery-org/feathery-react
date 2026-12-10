// Client-side image utilities for inserting & replacing images in PptxEditor:
// - Magic-byte format sniffing (prevents extension/byte mismatches in OOXML)
// - Fast binary dimension sniffing (PNG/JPEG/GIF/WEBP) with browser Image fallback
// - Safe file, URL, DataTransfer, and clipboard image readers

import type { Deck, Shape, Slide } from '../core/model/types';
import type { ImageDimensions } from '../core/model/edit';
import { pictureRelationship } from '../core/model/import';

export interface LoadedImageAsset {
  bytes: Uint8Array;
  extension: string;
  naturalSize: ImageDimensions | null;
}

export function sniffImageExtension(
  bytes: Uint8Array,
  fallback = 'png'
): string {
  if (bytes.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return 'png';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'jpg';
    }
    // GIF: "GIF8"
    if (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    ) {
      return 'gif';
    }
    // WEBP: "RIFF"...."WEBP"
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'webp';
    }
  }
  // SVG text check
  const head = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.slice(0, Math.min(bytes.length, 256))
  );
  if (/<svg[\s>]/i.test(head)) return 'svg';

  const norm = fallback.toLowerCase().replace(/^\./, '').replace('jpeg', 'jpg');
  if (['png', 'jpg', 'gif', 'webp', 'svg'].includes(norm)) return norm;
  return 'png';
}

export function mimeForImageExtension(ext: string): string {
  const norm = ext.toLowerCase().replace(/^\./, '').replace('jpeg', 'jpg');
  if (norm === 'jpg') return 'image/jpeg';
  if (norm === 'gif') return 'image/gif';
  if (norm === 'webp') return 'image/webp';
  if (norm === 'svg') return 'image/svg+xml';
  return 'image/png';
}

function extensionFromMime(mime: string | undefined): string {
  if (!mime) return 'png';
  const lower = mime.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('svg')) return 'svg';
  return 'png';
}

/** Synchronously parse image dimensions from PNG / GIF / JPEG / SVG headers. */
export function parseImageDimensions(
  bytes: Uint8Array
): ImageDimensions | null {
  // PNG IHDR: width @ 16..20, height @ 20..24 (big-endian)
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { width, height };
  }

  // GIF: width @ 6..8, height @ 8..10 (little-endian)
  if (
    bytes.length >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (width > 0 && height > 0) return { width, height };
  }

  // JPEG: scan SOF0..SOF3 markers
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    let offset = 2;
    while (offset + 8 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) break;
      const marker = bytes[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) continue;
      if (offset + 1 >= bytes.length) break;
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2 || offset + segLen > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 7 < bytes.length) {
          const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
          const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
          if (width > 0 && height > 0) return { width, height };
        }
        break;
      }
      offset += segLen;
    }
  }

  // SVG viewBox / width & height
  const head = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.slice(0, Math.min(bytes.length, 512))
  );
  if (/<svg[\s>]/i.test(head)) {
    const vb =
      /viewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(
        head
      );
    if (vb) {
      const width = parseFloat(vb[1]);
      const height = parseFloat(vb[2]);
      if (width > 0 && height > 0) return { width, height };
    }
    const wMatch = /\bwidth\s*=\s*["']([\d.]+)/i.exec(head);
    const hMatch = /\bheight\s*=\s*["']([\d.]+)/i.exec(head);
    if (wMatch && hMatch) {
      const width = parseFloat(wMatch[1]);
      const height = parseFloat(hMatch[1]);
      if (width > 0 && height > 0) return { width, height };
    }
  }

  return null;
}

export async function measureImageBytes(
  bytes: Uint8Array,
  extension?: string
): Promise<ImageDimensions | null> {
  const parsed = parseImageDimensions(bytes);
  if (parsed) return parsed;
  if (
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    !URL.createObjectURL
  ) {
    return null;
  }
  const mime = mimeForImageExtension(extension || sniffImageExtension(bytes));
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: mime })
  );
  try {
    return await new Promise<ImageDimensions | null>((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => resolve(null), 1500);
      img.onload = () => {
        clearTimeout(timer);
        resolve(
          img.naturalWidth > 0 && img.naturalHeight > 0
            ? { width: img.naturalWidth, height: img.naturalHeight }
            : null
        );
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Read natural pixel dimensions of a picture already embedded in the deck. */
export async function measurePictureInDeck(
  deck: Deck,
  slide: Slide,
  shape: Shape
): Promise<ImageDimensions | null> {
  if (shape.type !== 'pic') return null;
  const rid = pictureRelationship(shape.node);
  const ownerPart = shape.ownerPart || slide.path;
  const target = rid ? deck.pkg.relTarget(ownerPart, rid) : undefined;
  const bytes = target ? deck.pkg.binary(target) : undefined;
  if (!bytes) return null;
  const ext = target?.split('.').pop();
  return measureImageBytes(bytes, ext);
}

/** Compute an aspect-ratio-preserving EMU box for inserting a new image. */
export function fitImageToDefaultBox(
  naturalSize: ImageDimensions | null,
  maxWidthEmu = 4 * 914400,
  maxHeightEmu = 3.5 * 914400
): { cx: number; cy: number } {
  let cx = (naturalSize?.width || 400) * 9525;
  let cy = (naturalSize?.height || 300) * 9525;
  if (cx > maxWidthEmu) {
    const k = maxWidthEmu / cx;
    cx *= k;
    cy *= k;
  }
  if (cy > maxHeightEmu) {
    const k = maxHeightEmu / cy;
    cx *= k;
    cy *= k;
  }
  return {
    cx: Math.max(200000, Math.round(cx)),
    cy: Math.max(200000, Math.round(cy))
  };
}

export async function readImageFromFile(file: File): Promise<LoadedImageAsset> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const rawExt =
    file.name.split('.').pop()?.toLowerCase() || extensionFromMime(file.type);
  const extension = sniffImageExtension(bytes, rawExt);
  const naturalSize = await measureImageBytes(bytes, extension);
  return { bytes, extension, naturalSize };
}

export async function readImageFromBlob(
  blob: Blob,
  fallbackName?: string
): Promise<LoadedImageAsset> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const rawExt =
    fallbackName?.split('.').pop()?.toLowerCase() ||
    extensionFromMime(blob.type);
  const extension = sniffImageExtension(bytes, rawExt);
  const naturalSize = await measureImageBytes(bytes, extension);
  return { bytes, extension, naturalSize };
}

export async function fetchImageFromUrl(
  rawUrl: string
): Promise<LoadedImageAsset> {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('Enter an image URL.');
  let normalized = trimmed;
  if (!/^(https?:\/\/|data:image\/)/i.test(normalized)) {
    normalized = `https://${normalized}`;
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalized);
  } catch {
    throw new Error(
      'Enter a valid image URL (e.g. https://example.com/photo.jpg).'
    );
  }
  if (!['http:', 'https:', 'data:'].includes(parsedUrl.protocol)) {
    throw new Error('Only http(s) and data image URLs are supported.');
  }

  let response: Response;
  try {
    response = await fetch(parsedUrl.href);
  } catch {
    throw new Error(
      'Could not load image from this URL (network or CORS blocked). Try uploading the file instead.'
    );
  }
  if (!response.ok) {
    throw new Error(
      `Image request failed (HTTP ${response.status}). Check the URL and try again.`
    );
  }
  const contentType = response.headers?.get?.('content-type') || '';
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (!bytes.length) {
    throw new Error('The URL returned an empty response.');
  }
  if (
    contentType &&
    !contentType.toLowerCase().startsWith('image/') &&
    !contentType.toLowerCase().includes('octet-stream')
  ) {
    // Allow if magic bytes prove it's an image despite generic/wrong header
    const sniffed = sniffImageExtension(bytes, '__unknown__');
    if (sniffed === '__unknown__' || parseImageDimensions(bytes) === null) {
      throw new Error('This URL did not return a valid image file.');
    }
  }
  const pathExt = parsedUrl.pathname.split('.').pop()?.toLowerCase();
  const fallbackExt = contentType.toLowerCase().startsWith('image/')
    ? extensionFromMime(contentType)
    : pathExt || 'png';
  const extension = sniffImageExtension(bytes, fallbackExt);
  const naturalSize = await measureImageBytes(bytes, extension);
  return { bytes, extension, naturalSize };
}

export async function readImageFromClipboard(): Promise<LoadedImageAsset | null> {
  const clip =
    typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (!clip || typeof clip.read !== 'function') {
    throw new Error(
      'Clipboard read is not available in this browser. Press Cmd+V / Ctrl+V directly on the slide.'
    );
  }
  let items: ClipboardItems;
  try {
    items = await clip.read();
  } catch {
    throw new Error(
      'Clipboard permission denied. Press Cmd+V / Ctrl+V directly on the slide instead.'
    );
  }
  for (const item of items) {
    const imgType = item.types.find((t) => t.startsWith('image/'));
    if (imgType) {
      const blob = await item.getType(imgType);
      return readImageFromBlob(blob);
    }
  }
  return null;
}

export function firstImageFileFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined
): File | null {
  if (!dataTransfer) return null;
  if (dataTransfer.files?.length) {
    for (let i = 0; i < dataTransfer.files.length; i++) {
      const f = dataTransfer.files[i];
      if (
        f.type.startsWith('image/') ||
        /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name)
      ) {
        return f;
      }
    }
  }
  if (dataTransfer.items?.length) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }
  return null;
}
