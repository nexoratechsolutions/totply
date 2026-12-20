import qrcode from 'qrcode-generator';
import { createDownload } from './api.js';

export function readFileAsDataUrl(file, maxBytes = 16_000_000) {
  if (!file || file.size > maxBytes) return Promise.reject(new Error('That file is too large.'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('That file could not be read.'));
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });
}

export function readTextFile(file, maxBytes = 12_000_000) {
  if (!file || file.size > maxBytes) return Promise.reject(new Error('That backup is too large.'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('That file could not be read.'));
    reader.onerror = () => reject(new Error('That backup could not be read.'));
    reader.readAsText(file);
  });
}

/**
 * Render an enrollment QR in a rounded, higher-correction style and run the exact
 * result back through jsQR before offering it. If the input URI cannot be round-tripped,
 * export a plain QR using the same matrix rather than risk an unscannable backup.
 */
export async function downloadEnrollmentQr(uri, label) {
  const { default: jsQR } = await import('jsqr');
  if (typeof uri !== 'string' || !uri.startsWith('otpauth://totp/') || uri.length > 1400) throw new Error('This setup URI is too long to export as QR.');
  const attempts = [{ kind: 'accurate', round: true }, { kind: 'accurate', round: false }];
  for (const style of attempts) {
    const qr = qrcode(0, style.kind === 'accurate' ? 'M' : 'L');
    qr.addData(uri);
    qr.make();
    const n = qr.getModuleCount();
    const sidebar = 194;
    const codeArea = 284;
    const pad = 60;
    const cell = Math.floor(codeArea / n);
    const codePx = cell * n;
    const width = sidebar + pad * 2 + codePx;
    const height = codePx + pad * 2 + 76;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fffefb'; ctx.fillRect(0, 0, width, height);
    // Brand column sits outside the decoder region (separate pure-white scan canvas).
    ctx.fillStyle = '#152b25'; ctx.fillRect(0, 0, sidebar, height);
    ctx.fillStyle = '#a9d3be'; ctx.font = '700 13px sans-serif'; ctx.fillText('TOTPly', 28, 60);
    ctx.fillStyle = '#ffffff'; ctx.font = '650 26px sans-serif';
    const lines = wrapLabel(label, 14, 3);
    lines.forEach((line, index) => ctx.fillText(line, 28, 131 + index * 34));
    ctx.fillStyle = '#b9c9c0'; ctx.font = '500 12px sans-serif'; ctx.fillText('Authenticator enrollment', 28, 131 + lines.length * 34 + 6);
    ctx.fillRect(28, height - 88, 28, 2);
    ctx.fillStyle = '#91a9a0'; ctx.fillText('Scan with a trusted app', 28, height - 55);
    ctx.fillText('Keep this QR private.', 28, height - 36);
    // Always render dark modules on an opaque paper-white field with a real quiet zone.
    const x0 = sidebar + pad, y0 = pad;
    ctx.fillStyle = '#12231e';
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        if (!qr.isDark(row, col)) continue;
        const x = x0 + col * cell, y = y0 + row * cell;
        if (style.round) {
          ctx.beginPath(); ctx.roundRect(x + .2, y + .2, Math.ceil(cell) - .4, Math.ceil(cell) - .4, 2.4); ctx.fill();
        } else ctx.fillRect(x, y, cell, cell);
      }
    }
    // Decode the full output independently and compare the payload byte-for-byte.
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const bitmap = await createImageBitmap(png);
    try {
      const dec = new OffscreenCanvas(width, height);
      const dctx = dec.getContext('2d', { willReadFrequently: true });
      dctx.drawImage(bitmap, 0, 0);
      const raw = jsQR(dctx.getImageData(0, 0, width, height).data, width, height);
      if (raw?.data === uri) {
        const safeLabel = String(label).replace(/[^a-z0-9._-]+/gi, '-').slice(0, 36) || 'account';
        createDownload(`totply-${safeLabel}-enrollment-qr.png`, png, 'image/png');
        return true;
      }
    } finally { bitmap.close(); }
  }
  throw new Error('Could not produce a verifiable QR. Use manual entry instead.');
}

function wrapLabel(text, size, maxLines) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    if ((line + ' ' + word).trim().length <= size) line = (line + ' ' + word).trim();
    else { if (line) lines.push(line); line = word.slice(0, size); }
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines.length ? lines : ['Authenticator'];
}
