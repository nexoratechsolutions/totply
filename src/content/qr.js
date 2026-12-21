/** Local QR reader: jsQR runs inside the isolated content-script world. No frame, network or page script access. */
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
