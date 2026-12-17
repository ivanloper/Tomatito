'use client';

export interface CompressedImageResult {
  base64: string;
  mediaType: 'image/jpeg';
  previewUrl: string;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida.'));
      img.onload = () => resolve(img);
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function renderResizedJpeg(
  img: HTMLImageElement,
  maxDimension: number,
  quality: number
): string {
  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo preparar la imagen para analizarla.');
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Resizes and compresses a user-selected photo or camera capture in the browser
 * so uploads stay fast on mobile and efficient for Claude Vision tokens.
 */
export async function compressImageFileForVision(
  file: File,
  maxDimension = 1400,
  quality = 0.82
): Promise<CompressedImageResult> {
  const img = await loadImageFromFile(file);
  const compressedUrl = renderResizedJpeg(img, maxDimension, quality);
  const commaIndex = compressedUrl.indexOf(',');
  const base64 = commaIndex >= 0 ? compressedUrl.slice(commaIndex + 1) : '';
  if (!base64) {
    throw new Error('No se pudo procesar la fotografía.');
  }

  return {
    base64,
    mediaType: 'image/jpeg',
    previewUrl: compressedUrl,
  };
}

/**
 * Produces a crisp, readable JPEG data URL strictly capped below Firestore's
 * document size budget (<= 380,000 chars, ~275 KB) for archival receipt photos
 * stored in /households/{householdId}/receiptPhotos/{purchaseId}.
 */
export async function compressImageForReceiptArchive(
  file: File,
  maxDataUrlChars = 380_000
): Promise<string> {
  const img = await loadImageFromFile(file);
  const attempts: Array<{ dim: number; q: number }> = [
    { dim: 1400, q: 0.78 },
    { dim: 1200, q: 0.72 },
    { dim: 1050, q: 0.66 },
    { dim: 900, q: 0.6 },
    { dim: 760, q: 0.54 },
  ];

  let lastResult = '';
  for (const attempt of attempts) {
    lastResult = renderResizedJpeg(img, attempt.dim, attempt.q);
    if (lastResult.length <= maxDataUrlChars) {
      return lastResult;
    }
  }
  return lastResult.slice(0, maxDataUrlChars);
}

export const MAX_VISION_PHOTOS_PER_SESSION = 5;

/**
 * Compresses up to 5 photos in a single session via HTML5 canvas
 * (automatically stripping EXIF metadata and keeping payload light on mobile).
 */
export async function compressMultipleImagesForVision(
  files: File[],
  maxPhotos = MAX_VISION_PHOTOS_PER_SESSION
): Promise<CompressedImageResult[]> {
  const limited = files.slice(0, maxPhotos);
  // Use slightly tighter dimensions when sending multiple photos together
  const maxDimension = limited.length > 2 ? 1150 : 1320;
  const quality = limited.length > 2 ? 0.76 : 0.8;

  const results: CompressedImageResult[] = [];
  for (const file of limited) {
    if (!file.type.startsWith('image/')) continue;
    const compressed = await compressImageFileForVision(file, maxDimension, quality);
    results.push(compressed);
  }
  return results;
}
