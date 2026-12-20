import { api } from '../shared/browser.js';

export { api };

export async function command(type, payload = {}) {
  try {
    const response = await api.runtime.sendMessage({ type, ...payload });
    if (!response?.ok) {
      const error = new Error(response?.error?.message ?? 'TOTPly could not complete that request.');
      error.code = response?.error?.code ?? 'UNAVAILABLE';
      throw error;
    }
    return response.data;
  } catch (error) {
    if (error.code) throw error;
    throw Object.assign(new Error('TOTPly could not connect to its local vault. Reopen the extension and try again.'), { code: 'DISCONNECTED' });
  }
}

export async function generateCodes(ids) {
  const response = await api.runtime.sendMessage({ type: 'totply.generate', ids });
  if (!response?.ok) {
    const error = new Error(response?.error?.message ?? 'Unlock TOTPly to view codes.');
    error.code = response?.error?.code ?? 'DISCONNECTED';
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
