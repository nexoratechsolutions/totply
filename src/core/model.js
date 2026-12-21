import { canonicalBase32 } from './base32.js';
import { DEFAULT_OTP, validateOtpParameters } from './otp.js';
import { validateCredential, VaultError, randomBytes } from '../crypto/webcrypto.js';
import { isValidSite, siteFromInput } from './domains.js';

export const LOCK_OPTIONS = Object.freeze([30_000, 60_000, 300_000, 900_000, 1_800_000, 3_600_000, 14_400_000, 43_200_000, 86_400_000, 259_200_000, 604_800_000]);
export const DEFAULT_SETTINGS = Object.freeze({
  lockMode: 'password',
  autoLockMs: 300_000,
  theme: 'system',
  detection: false,
  autofill: 'ask',
  notifications: true,
  fillDelayMs: 700,
});
export const MAX_ACCOUNTS = 400;
export const MAX_ICON_LENGTH = 380_000;
export const THEMES = Object.freeze(['system', 'light', 'dark']);
export const FILL_MODES = Object.freeze(['ask', 'trusted', 'off']);

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

function text(value, max, fallback = '') {
  // Line breaks in separate fields become spaces; control characters inside a field are removed.
  return String(value ?? '').normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, max) || fallback;
}

export function normalizeNewId() {
  return crypto.randomUUID();
}

export function cleanBackupAccounts(input) {
  if (!Array.isArray(input) || input.length > MAX_ACCOUNTS * 2) throw new VaultError('INVALID_FORMAT', 'The backup has an invalid number of accounts.');
  return input.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new VaultError('INVALID_FORMAT', 'A backup account is invalid.');
    const issuer = text(raw.issuer, 80);
    if (!issuer) throw new VaultError('INVALID_FORMAT', 'A backup account is missing its service name.');
    establishSecret(raw.secret);
    return {
      id: typeof raw.id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(raw.id) ? raw.id : normalizeNewId(),
      issuer,
      accountName: text(raw.accountName, 120),
      secret: raw.secret,
      ...validateOtpParameters(raw),
      site: isValidSite(raw.site) ? raw.site : '',
      notes: text(raw.notes, 300),
      icon: typeof raw.icon === 'string' && raw.icon.length <= MAX_ICON_LENGTH ? raw.icon : '',
      favorite: raw.favorite === true,
      createdAt: typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? new Date(raw.createdAt).toISOString() : new Date().toISOString(),
    };
  });
}

export function establishSecret(input) {
  try {
    return canonicalBase32(input);
  } catch (error) {
    throw new VaultError('INVALID_FORMAT', error.message);
  }
}

/** Strict shape for UI-originated mutations. Only background code writes the vault. */
export function normalizeAccountInput(input) {
  if (!input || typeof input !== 'object') throw new VaultError('INVALID_FORMAT', 'Account details are missing.');
  const issuer = text(input.issuer, 80);
  if (!issuer) throw new VaultError('INVALID_FORMAT', 'Give this account a service name.');
  const params = validateOtpParameters(input);
  const siteRaw = text(input.site, 210).toLowerCase();
  let site = '';
  if (siteRaw) {
    site = siteFromInput(siteRaw);
    if (!site) throw new VaultError('INVALID_FORMAT', 'Enter a website like example.com.');
  }
  let icon = '';
  if (input.icon != null && input.icon !== '') {
    if (typeof input.icon !== 'string' || input.icon.length > MAX_ICON_LENGTH || !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(input.icon)) {
      throw new VaultError('INVALID_FORMAT', 'Use a small PNG, JPEG, WebP or GIF image for the custom icon.');
    }
    const binary = atob(input.icon.split(',')[1]);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    if (bytes.length < 8 || bytes.length > 128_000 || !matchesImageSignature(bytes)) {
      throw new VaultError('INVALID_FORMAT', 'The custom icon is not a valid PNG, JPEG, WebP or GIF image.');
    }
    icon = input.icon;
  }
  const result = { issuer, accountName: text(input.accountName, 120), ...params, site, notes: text(input.notes, 300), icon };
  if (input.secret !== undefined && input.secret !== null && input.secret !== '') {
    const secret = establishSecret(input.secret);
    if (secret.length < 16) throw new VaultError('INVALID_FORMAT', 'Enter a valid base32 secret (at least 16 characters).');
    result.secret = secret;
  }
  return result;
}

function matchesImageSignature(bytes) {
  const starts = (...values) => values.every((value, i) => bytes[i] === value);
  const ascii = (start, value) => [...value].every((char, i) => bytes[start + i] === char.charCodeAt(0));
  return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    || starts(0xff, 0xd8, 0xff)
    || (ascii(0, 'GIF87a') || ascii(0, 'GIF89a'))
    || (ascii(0, 'RIFF') && ascii(8, 'WEBP'));
}

export function toPublicAccount(account) {
  return {
    id: account.id, issuer: account.issuer, accountName: account.accountName,
    algorithm: account.algorithm, digits: account.digits, period: account.period,
    site: account.site, notes: account.notes, icon: account.icon,
    favorite: account.favorite === true, createdAt: account.createdAt, updatedAt: account.updatedAt,
  };
}

/** Metadata shown in a detection offer. Never includes a secret. */
export function publicDraft(draft) {
  return {
    draftId: draft.draftId, issuer: draft.issuer, accountName: draft.accountName, site: draft.site,
    hostname: draft.hostname, source: draft.source, detectedAt: draft.detectedAt,
    duplicateOf: draft.duplicateOf ?? null,
  };
}

export function normalizeSettings(input = {}) {
  const settings = { ...DEFAULT_SETTINGS };
  if (LOCK_OPTIONS.includes(input.autoLockMs)) settings.autoLockMs = input.autoLockMs;
  if (THEMES.includes(input.theme)) settings.theme = input.theme;
  if (FILL_MODES.includes(input.autofill)) settings.autofill = input.autofill;
  if ([0, 400, 700, 1000].includes(input.fillDelayMs)) settings.fillDelayMs = input.fillDelayMs;
  for (const key of ['detection', 'notifications']) if (typeof input[key] === 'boolean') settings[key] = input[key];
  return settings;
}

export function newVault(credential, options = {}) {
  const type = validateCredential(credential, options.type ?? 'password');
  const createdAt = new Date().toISOString();
  return {
    payload: {
      schema: 1, accounts: [], settings: { ...normalizeSettings(options.settings), lockMode: type }, trustedSites: [], pendingDrafts: [],
      createdAt, updatedAt: createdAt,
    },
    lock: { type },
  };
}

/** Restore an already validated account list into an empty vault or merge into an unlocked vault. */
export function restoreAccounts(payload, input, { preferNewVault = false } = {}) {
  const imported = cleanBackupAccounts(input);
  if (preferNewVault) {
    if (imported.length > MAX_ACCOUNTS) throw new VaultError('INVALID_FORMAT', `A vault can hold up to ${MAX_ACCOUNTS} accounts.`);
    return { payload: { ...payload, accounts: imported }, added: imported.length, skipped: 0 };
  }
  const accounts = [...payload.accounts];
  const ids = new Set(accounts.map((account) => account.id));
  const fingerprint = (account) => [account.secret, account.issuer.toLocaleLowerCase(), account.accountName.toLocaleLowerCase(), account.site].join('|');
  const existing = new Set(accounts.map(fingerprint));
  let added = 0;
  let skipped = 0;
  for (const account of imported) {
    const key = fingerprint(account);
    if (existing.has(key)) {
      skipped++;
      continue;
    }
    if (accounts.length >= MAX_ACCOUNTS) throw new VaultError('VAULT_FULL', `A vault can hold up to ${MAX_ACCOUNTS} accounts. Nothing was imported.`);
    let id = account.id;
    while (ids.has(id)) id = normalizeNewId();
    accounts.push({ ...account, id: normalizeNewId(), createdAt: new Date().toISOString() });
    ids.add(id);
    existing.add(key);
    added++;
  }
  return { payload: { ...payload, accounts }, added, skipped };
}

export { text as cleanText, DEFAULT_OTP };
