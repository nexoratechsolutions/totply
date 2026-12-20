/** Local QR reader: jsQR in our isolated world; BarcodeDetector, when available, in a same-site iframe. */
import jsQR from 'jsqr';

export function decodeQrPixels(pixels, width, height) {
  return jsQR(pixels, width, height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

export async function localQrFromFile(file) {
  if (!file || file.size > 12_000_000 || !/^image\/(png|jpeg|webp|bmp)$/.test(file.type)) throw new Error('Choose a PNG, JPEG, WebP or BMP image up to 12 MB.');
  const bitmap = await createImageBitmap(file, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    if (bitmap.width < 21 || bitmap.height < 21 || bitmap.width * bitmap.height > 36_000_000 || Math.min(bitmap.width, bitmap.height) < 21) throw new Error('The image is too small or too large. Use an image up to 6000 pixels on each side.');
    let uri = null;
    const native = await nativeDecode(bitmap);
    if (native) uri = validateOtpUri(native);
    // A crop to the central square often distinguishes a QR on a larger screenshot.
    const side = Math.min(bitmap.width, bitmap.height);
    const sourceX = Math.floor((bitmap.width - side) / 2);
    const sourceY = Math.floor((bitmap.height - side) / 2);
    const sizes = [1024, 512, 300].filter((size) => side >= size);
    if (!sizes.length && side >= 60) sizes.push(side);
    for (const size of sizes) {
      if (uri) break;
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      const pad = Math.round(size * 0.025);
      // Preserve the square QR when it sits within a full rectangular screenshot; padded letterboxing is white, never a crop of quiet zone.
      const region = Math.min(bitmap.width, bitmap.height);
      ctx.drawImage(bitmap, Math.floor((bitmap.width - region) / 2), Math.floor((bitmap.height - region) / 2), region, region, pad, pad, size - pad * 2, size - pad * 2);
      const pixels = ctx.getImageData(0, 0, size, size);
      const raw = decodeQrPixels(pixels.data, size, size);
      if (raw) uri = validateOtpUri(raw);
    }
    if (!uri) {
      // Last-resort full-frame decode for a rectangular setup card containing a QR on one side.
      const maxSide = Math.max(bitmap.width, bitmap.height);
      if (maxSide > 1800) throw new Error('No authenticator QR code found. Try a sharper, uncropped screenshot of the QR code.');
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, bitmap.width, bitmap.height);
      ctx.drawImage(bitmap, 0, 0);
      const raw = decodeQrPixels(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data, bitmap.width, bitmap.height);
      if (raw) uri = validateOtpUri(raw);
    }
    if (!uri) throw new Error('No authenticator QR code found. Try a sharper, uncropped image.');
    return uri;
  } finally { bitmap.close(); }
}

export function validateOtpUri(raw) {
  if (typeof raw !== 'string' || raw.length > 4096 || !raw.trim().toLowerCase().startsWith('otpauth://totp/')) throw new Error('Only time-based authenticator setup QR codes are supported.');
  return raw.trim();
}

async function nativeDecode(bitmap) {
  const ext = globalThis.browser ?? globalThis.chrome;
  const frame = document.createElement('iframe');
  frame.id = 'totply-code-qr';
  frame.setAttribute('aria-label', 'Local QR decoder');
  frame.tabIndex = -1;
  // Our extension-origin frame inherits website detection permission but has no page DOM, scripts, or network access.
  Object.assign(frame.style, { position: 'fixed', opacity: '0', pointerEvents: 'none', width: '1px', height: '1px', border: '0', left: '-9999px' });
  frame.src = ext.runtime.getURL('frame.html');
  let listener;
  let timer = setTimeout(() => cleanup(), 2500);
  const cleanup = () => { clearTimeout(timer); clearTimeout(readyTimeout); window.removeEventListener('message', listener); frame.remove(); };
  let readyTimeout;
  try {
    await new Promise((resolve, reject) => {
      listener = (event) => {
        if (event.source !== frame.contentWindow || event.data?.type !== 'totply.frame.ready') return;
        clearTimeout(readyTimeout);
        resolve();
      };
      readyTimeout = setTimeout(() => reject(new Error('QR frame timeout')), 1800);
      window.addEventListener('message', listener);
      (document.body || document.documentElement).append(frame);
    });
    const id = Math.floor(Math.random() * 1_000_000_000) + 1;
    return await new Promise((resolve) => {
      clearTimeout(timer);
      clearTimeout(readyTimeout);
      readyTimeout = setTimeout(() => resolve(null), 2500);
      listener = (event) => {
        if (event.source !== frame.contentWindow || event.data?.type !== 'totply.frame.result' || event.data.id !== id) return;
        clearTimeout(readyTimeout); resolve(typeof event.data.uri === 'string' ? event.data.uri : null);
      };
      window.addEventListener('message', listener);
      frame.contentWindow.postMessage({ type: 'totply.frame.detect', id, image: bitmap }, ext.runtime.getURL('').slice(0, -1));
    });
  } catch { return null; } finally { cleanup(); }
}
