/** Extension-origin sandbox for the browser's native BarcodeDetector. No network or DOM of the visited site. */
import { api as runtime } from '../shared/browser.js';
import { validateOtpUri } from '../content/qr.js';

if (parent !== window && location.href.startsWith(runtime.getURL('frame.html'))) {
  const origin = new URL(runtime.getURL('')).origin;
  parent.postMessage({ type: 'totply.frame.ready' }, origin);
  window.addEventListener('message', async (event) => {
    if (event.source !== parent || event.origin !== origin || event.data?.type !== 'totply.frame.detect') return;
    const { id, image } = event.data;
    if (typeof id !== 'number' || id < 0 || id > 2147483647) return;
    let uri = null;
    try {
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap && image.width >= 21 && image.height >= 21 && image.width * image.height <= 36_000_000 && typeof BarcodeDetector !== 'undefined') {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        const found = await detector.detect(image);
        uri = found.map((item) => item.rawValue).find((value) => typeof value === 'string' && value.toLowerCase().startsWith('otpauth://totp/'));
        if (uri) uri = validateOtpUri(uri);
      }
    } catch { uri = null; }
    image?.close?.();
    parent.postMessage({ type: 'totply.frame.result', id, uri }, origin);
  });
}
