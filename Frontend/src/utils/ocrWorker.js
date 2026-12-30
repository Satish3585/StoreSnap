let tesseractPromise = null;

async function loadTesseract() {
  if (!tesseractPromise) {
    tesseractPromise = import('tesseract.js');
  }
  return tesseractPromise;
}

/**
 * Lightweight client-side image preprocessing for OCR:
 * scales small/huge photos to a practical resolution, converts to grayscale,
 * and stretches contrast so dot-matrix expiry prints are easier for Tesseract to read.
 * Falls back cleanly to the original image source if canvas processing fails.
 */
async function preprocessImageForOcr(imageSource) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return imageSource;
  }

  let objectUrl = '';
  try {
    const src =
      typeof imageSource === 'string'
        ? imageSource
        : imageSource instanceof Blob
          ? (objectUrl = URL.createObjectURL(imageSource))
          : '';
    if (!src) return imageSource;

    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = src;
    });

    const maxDim = 1600;
    const minDim = 800;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (!width || !height) return imageSource;

    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    } else if (width < minDim && height < minDim) {
      const scale = Math.min(2, minDim / Math.max(width, height));
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return imageSource;

    ctx.drawImage(img, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    let minLuma = 255;
    let maxLuma = 0;
    for (let i = 0; i < data.length; i += 4) {
      const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
    }

    const range = Math.max(1, maxLuma - minLuma);
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const stretched = Math.max(0, Math.min(255, Math.round(((luma - minLuma) / range) * 255)));
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
    }
    ctx.putImageData(imgData, 0, 0);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob || imageSource;
  } catch {
    return imageSource;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Runs client-side OCR in a Tesseract.js web worker on a File/Blob/ObjectURL.
 * Lazy-loaded on demand so the initial StoreSnap bundle stays fast.
 */
export async function recognizeLabelText(imageSource, { lang = 'eng', onProgress } = {}) {
  const mod = await loadTesseract();
  const Tesseract = mod.default || mod;
  const prepared = await preprocessImageForOcr(imageSource);

  const result = await Tesseract.recognize(prepared, lang, {
    logger: (info) => {
      if (typeof onProgress === 'function' && info?.status === 'recognizing text') {
        onProgress(Math.round((info.progress || 0) * 100));
      }
    },
  });

  const text = String(result?.data?.text || '').trim();
  const rawConf = Number(result?.data?.confidence || 0);
  const confidence = Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf / 100)) : 0;

  return { text, confidence };
}
