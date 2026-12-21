export const ALL_SITES_ORIGINS = Object.freeze(['https://*/*', 'http://*/*']);
export const LOCK_ALARM = 'totply-lock-check';

export const EVENTS = Object.freeze({
  SETUP_DETECTED: 'Authenticator setup detected',
  ACCOUNT_SAVED: 'Account saved',
  FIELD_DETECTED: 'Verification field detected',
  ACCOUNT_MATCHED: 'Matching authenticator found',
  MULTIPLE_ACCOUNTS: 'Choose an authenticator',
  CODE_FILLED: 'Code filled - nothing was submitted',
  UNLOCKED: 'Vault unlocked',
  LOCKED: 'Vault locked',
});

export const CONTENT_MESSAGES = new Set([
  'totply.hello', 'fill.detect', 'fill.choose', 'fill.code', 'fill.cancel', 'fill.result',
  'setup.candidate', 'setup.dismiss', 'totply.resume', 'totply.bye', 'totply.open', 'totply.preview', 'totply.permission', 'vault.unlock',
]);

export const UI_MESSAGES = new Set([
  'app.snapshot', 'vault.create', 'vault.unlock', 'vault.lock', 'vault.touch', 'vault.changePasscode',
  'vault.peekPin', 'account.save', 'account.delete', 'account.favorite', 'settings.update',
  'trusted.add', 'trusted.remove', 'backup.export', 'backup.import', 'backup.preview', 'draft.get', 'draft.discard-all', 'fill.active',
]);

/** Extension pages can live in a tab (options, popup opened as a review tab). Firefox toolbar popups report frameId null. */
export function isExtensionPageSender(sender, { extensionId, extensionBase }) {
  if (!sender || sender.id !== extensionId) return false;
  if (sender.frameId != null && sender.frameId !== 0) return false;
  return typeof sender.url === 'string' && sender.url.startsWith(extensionBase);
}

export function errorEnvelope(error) {
  if (error?.code && error?.message) return { ok: false, error: { code: error.code, message: error.message } };
  if (error?.name === 'QuotaExceededError') return { ok: false, error: { code: 'STORAGE_FULL', message: 'Browser storage is full. Export a backup and free some space.' } };
  return { ok: false, error: { code: 'UNAVAILABLE', message: 'TOTPly could not complete that request. Nothing was filled or submitted.' } };
}

export function toast(page, message, kind = 'info', key = `${Date.now()}-${Math.random()}`) {
  return { kind, key, message };
}
