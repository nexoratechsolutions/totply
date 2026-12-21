import { api } from '../shared/browser.js';
import { logError } from '../shared/log.js';

export { api };

export async function command(type, payload = {}) {
  try {
    const response = await api.runtime.sendMessage({ type, ...payload });
    if (!response?.ok) {
      const message = response?.error?.message ?? (response === undefined || response === null
        ? 'TOTPly could not reach its background service. Reopen the extension and try again.'
        : 'TOTPly could not complete that request.');
      const error = Object.assign(new Error(message), { code: response?.error?.code ?? 'UNAVAILABLE' });
      void logError('ui', error, { type, code: error.code });
      throw error;
    }
    return response.data;
  } catch (error) {
    if (error?.code) throw error;
    const disconnected = Object.assign(new Error('TOTPly could not connect to its local vault. Reopen the extension and try again.'), { code: 'DISCONNECTED' });
    void logError('ui', error, { type, code: 'DISCONNECTED' });
    throw disconnected;
  }
}

export async function generateCodes(ids) {
  const response = await api.runtime.sendMessage({ type: 'totply.generate', ids });
  if (!response?.ok) {
    const error = Object.assign(new Error(response?.error?.message ?? 'Unlock TOTPly to view codes.'), { code: response?.error?.code ?? 'DISCONNECTED' });
    void logError('ui', error, { type: 'totply.generate', code: error.code });
    throw error;
  }
  return response.data;
}

export const secondsLeft = (expiresAt, now) => Math.max(0, Math.ceil((expiresAt - now) / 1000));

export function createDownload(filename, value, type = 'application/json') {
  const blob = new Blob([value], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Delay revocation until the browser has started the local download.
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
