/** Firefox exposes browser.* promises; Chromium exposes equivalent chrome.* promises in MV3. */
export const api = globalThis.browser ?? globalThis.chrome;
export const extensionOrigin = api.runtime.getURL('');
