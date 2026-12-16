import { PREVIEW_MAX, PREVIEW_QUALITY, READING_QUALITY, THUMB_MAX, THUMB_QUALITY, budgetScale, fitWithin, readingPixelsFor, readingSize } from './sizing';

/**
 * Turns one captured file into what we store (R19):
 *   original: the exact bytes captured, never re-encoded (design work, receipt legibility)
 *   preview : ≤1600px JPEG for detail views
 *   thumb   : ≤400px JPEG for browsing grids
 *
 * Phone photos are 12–48 MP. To stay inside iOS Safari's memory limits we
 * decode ONE image at a time, ask the decoder to downscale while decoding
 * when the browser supports it, and only ever draw the small outputs.
 * PDFs (online receipts) and formats the browser can't decode keep their
 * original only; the app shows a file icon for those.
 */

export interface ProcessedImage {
  original: Blob;
  contentType: string;
  preview: Blob | null;
  thumb: Blob | null;
  width: number | null;
  height: number | null;
  /** Why previews are missing, when they are. */
  note: string | null;
  ms: number;
}

let chain: Promise<unknown> = Promise.resolve();

/** Serialises processing so two big photos are never decoded at once. */
export function processImage(file: Blob): Promise<ProcessedImage> {
  const run = chain.then(() => processOne(file));
  chain = run.catch(() => undefined);
  return run;
}

async function processOne(file: Blob): Promise<ProcessedImage> {
  const started = performance.now();
  const contentType = file.type || 'application/octet-stream';
  const base = { original: file, contentType };

  if (contentType === 'application/pdf') {
    return { ...base, preview: null, thumb: null, width: null, height: null, note: 'PDF kept as is', ms: performance.now() - started };
  }

  let full: { width: number; height: number };
  try {
    full = await measure(file);
  } catch {
    return {
      ...base,
      preview: null,
      thumb: null,
      width: null,
      height: null,
      note: 'This browser can’t read this image type; the original is kept',
      ms: performance.now() - started,
    };
  }

  const previewSize = fitWithin(full.width, full.height, PREVIEW_MAX);
  const preview = await render(file, previewSize, PREVIEW_QUALITY);
  // Thumb from the preview: far cheaper than decoding the original again.
  const thumb = await render(preview, fitWithin(previewSize.width, previewSize.height, THUMB_MAX), THUMB_QUALITY);

  return { ...base, preview, thumb, width: full.width, height: full.height, note: null, ms: performance.now() - started };
}

/** Oriented dimensions without keeping a full-size bitmap around. */
async function measure(file: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

async function decodeAt(file: Blob, size: { width: number; height: number }): Promise<ImageBitmap> {
  try {
    // Downscale during decode where supported: much less memory than decoding 48 MP.
    return await createImageBitmap(file, {
      imageOrientation: 'from-image',
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: 'high',
    });
  } catch {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  }
}

async function render(file: Blob, size: { width: number; height: number }, quality: number): Promise<Blob> {
  const bmp = await decodeAt(file, size);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // White under any transparency, since JPEG has none.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(bmp, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    canvas.width = canvas.height = 0; // release the backing store right away (iOS)
    if (!blob) throw new Error('Could not encode the image');
    return blob;
  } finally {
    bmp.close();
  }
}

/**
 * The image sent to the receipt reader: the original when it is already a
 * sensible size and type, otherwise a ≤4096px JPEG within `maxPixels`, made
 * from the original (never from the 1600px preview, too small for long receipts).
 */
async function readingImage(img: ProcessedImage, maxPixels: number, allowOriginal: boolean): Promise<{ blob: Blob; mimeType: string }> {
  if (img.contentType === 'application/pdf' || img.width === null || img.height === null) {
    return { blob: img.original, mimeType: img.contentType };
  }
  const size = readingSize(img.width, img.height, maxPixels);
  const fits = size.width === img.width && size.height === img.height;
  if (allowOriginal && fits && /^image\/(jpeg|png|webp)$/.test(img.contentType) && img.original.size <= 6_000_000) {
    return { blob: img.original, mimeType: img.contentType };
  }
  const run = chain.then(() => render(img.original, size, READING_QUALITY));
  chain = run.catch(() => undefined);
  return { blob: await run, mimeType: 'image/jpeg' };
}

/**
 * Everything sent for one reading, kept under Google's 20 MB request limit:
 * if the photos come out too large together, all of them are made smaller
 * (up to twice more) until they fit. A PDF can't be shrunk; one that is too
 * large fails with a plain reason.
 */
export async function readingImages(imgs: ProcessedImage[]): Promise<{ blob: Blob; mimeType: string }[]> {
  let cap = readingPixelsFor(imgs.length);
  let parts = await Promise.all(imgs.map((img) => readingImage(img, cap, true)));
  for (let round = 0; round < 3; round++) {
    const bytes = parts.reduce((n, p) => n + p.blob.size, 0);
    const k = budgetScale(bytes);
    if (k === 1) return parts;
    if (imgs.every((img) => img.width === null)) break; // PDFs only: nothing to shrink
    cap = Math.floor(cap * k);
    parts = await Promise.all(imgs.map((img) => readingImage(img, cap, false)));
  }
  if (budgetScale(parts.reduce((n, p) => n + p.blob.size, 0)) !== 1) {
    throw new Error('TOO_LARGE: The photos are too large to read together. Read fewer sections at once, or add the rest as a page after saving.');
  }
  return parts;
}
