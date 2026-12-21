import {
  VaultError, base64ToBytes, bytesToBase64, createVault, openVaultWithRawKey,
  sealVault, unlockVault, validateCredential,
} from '../crypto/webcrypto.js';
import { cleanBackupAccounts, newVault, normalizeSettings, normalizeAccountInput, restoreAccounts, toPublicAccount } from '../core/model.js';
import { generateTotp } from '../core/otp.js';
import { readVaultRecord, writeVaultRecord } from '../storage/indexed-vault.js';
import { siteFromInput } from '../core/domains.js';

const SESSION_KEY = 'totply.memory-session';

/**
 * Serializes all vault mutations. IndexedDB holds only AES-GCM ciphertext.
 * While unlocked, the derived key exists in memory and in browser session storage
 * (memory-backed, not persisted across browser restarts, unavailable to web pages).
 * The master password and PIN are never written to disk or browser storage.
 */
export class VaultSession {
  constructor({ sessionArea, onAutoLock }) {
    this.sessionArea = sessionArea;
    this.onAutoLock = onAutoLock;
    this.rawKey = null;
    this.pin = null;
    this.lockMeta = { type: 'password', pendingPinReveal: false };
    this.lastActiveAt = 0;
    this.queue = Promise.resolve();
    this.loaded = false;
    this.generation = 0;
    this.pinRevealUntil = 0;
  }

  enqueue(task) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  async init() {
    if (this.loaded) return;
    this.loaded = true;
    const record = await readVaultRecord();
    this.record = record;
    if (!record) return;
    let stored = null;
    try {
      stored = (await this.sessionArea.get(SESSION_KEY))[SESSION_KEY] ?? null;
    } catch { /* Session storage is optional; a worker restart then requires unlocking. */ }
    if (stored?.version === 2 && typeof stored.rawKey === 'string') {
      this.lastActiveAt = Number.isFinite(stored.lastActiveAt) ? stored.lastActiveAt : 0;
      this.lockMeta = { type: stored.lockType === 'pin' ? 'pin' : 'password', pendingPinReveal: false };
      try {
        const raw = base64ToBytes(stored.rawKey);
        const opened = await openVaultWithRawKey(record, raw);
        this.payload = opened.payload;
        this.key = opened.key;
        this.rawKey = raw;
        this.lockMeta.type = this.payload.settings.lockMode === 'pin' ? 'pin' : 'password';
      } catch {
        await this.clearSession();
        this.resetWipe();
      }
    } else if (stored?.lockType) {
      this.lockMeta = { type: stored.lockType === 'pin' ? 'pin' : 'password', pendingPinReveal: false };
    }
    if (this.isUnlocked() && this.maybeExpire(Date.now())) await this.autoLock();
  }

  async persistSession() {
    if (!this.isUnlocked()) {
      await this.sessionArea.set({ [SESSION_KEY]: { version: 2, lockType: this.lockMeta.type, lastActiveAt: 0 } }).catch(() => {});
      return;
    }
    try {
      await this.sessionArea.set({
        [SESSION_KEY]: { version: 2, lockType: this.lockMeta.type, lastActiveAt: this.lastActiveAt, rawKey: bytesToBase64(this.rawKey) },
      });
    } catch {
      // In memory the vault stays usable. A future worker restart simply requires unlocking.
    }
  }

  async clearSession() { await this.sessionArea.remove(SESSION_KEY).catch(() => {}); }

  isUnlocked() {
    return Boolean(this.payload && this.key && this.rawKey?.byteLength === 32);
  }

  maybeExpire(now = Date.now()) {
    if (!this.isUnlocked()) return false;
    return !Number.isFinite(this.lastActiveAt) || now - this.lastActiveAt >= this.payload.settings.autoLockMs;
  }

  /** Zero the mutable key buffer; drop plaintext and PIN references. JS cannot guarantee GC timing. */
  resetWipe() {
    this.rawKey?.fill(0);
    this.rawKey = null;
    this.key = null;
    this.payload = null;
    this.pin = null;
    this.pinRevealUntil = 0;
  }

  async autoLock() {
    if (!this.isUnlocked()) return;
    this.resetWipe();
    this.lockMeta.pendingPinReveal = false;
    await this.persistSession();
    this.onAutoLock?.();
  }

  async touch(now = Date.now(), persist = false) {
    if (!this.isUnlocked() || this.maybeExpire(now)) return this.state(now);
    this.lastActiveAt = now;
    if (persist) await this.persistSession();
    return this.state(now);
  }

  state(now = Date.now()) {
    const unlocked = this.isUnlocked() && !this.maybeExpire(now);
    return {
      hasVault: Boolean(this.record),
      unlocked,
      lockType: this.lockMeta.type,
      pendingPinReveal: unlocked && this.lockMeta.type === 'pin' && this.lockMeta.pendingPinReveal === true,
      expiresAt: unlocked ? this.lastActiveAt + this.payload.settings.autoLockMs : null,
      generation: this.generation,
      ...(unlocked ? {
        settings: { ...this.payload.settings },
        accounts: this.payload.accounts.map(toPublicAccount),
        trustedSites: [...this.payload.trustedSites],
        pendingDrafts: (this.payload.pendingDrafts ?? []).map((draft) => ({
          draftId: draft.draftId, issuer: draft.issuer, accountName: draft.accountName, site: draft.site,
          hostname: draft.hostname, source: draft.source, detectedAt: draft.detectedAt, duplicateOf: draft.duplicateOf ?? null,
        })),
      } : {}),
    };
  }

  async create(passcode, { type = 'password', settings } = {}) {
    return this.enqueue(async () => {
      await this.init();
      if (this.record) throw new VaultError('VAULT_EXISTS', 'A vault already exists. Unlock it to make changes.');
      validateCredential(passcode, type);
      if (settings?.detection === true) throw new VaultError('INVALID_FORMAT', 'Website detection can only be enabled after unlocking.');
      const state = newVault(passcode, { type, settings });
      const sealed = await createVault(state.payload, passcode, { type });
      await writeVaultRecord(sealed.record);
      this.record = sealed.record;
      this.payload = state.payload;
      this.key = sealed.key;
      this.rawKey = sealed.rawKey;
      this.lastActiveAt = Date.now();
      this.generation++;
      this.lockMeta = { type, pendingPinReveal: type === 'pin' };
      this.pin = type === 'pin' ? passcode : null;
      this.pinRevealUntil = Date.now() + 60_000;
      await this.persistSession();
      return this.state();
    });
  }

  async unlock(passcode) {
    return this.enqueue(async () => {
      await this.init();
      if (!this.record) throw new VaultError('NO_VAULT', 'Create a vault first.');
      if (this.isUnlocked() && this.generation > 0) return this.state();
      const opened = await unlockVault(this.record, passcode);
      this.payload = opened.payload;
      this.key = opened.key;
      this.rawKey = opened.rawKey;
      this.generation++;
      const type = this.payload.settings.lockMode === 'pin' && /^\d{6,12}$/.test(passcode) ? 'pin' : 'password';
      this.lockMeta = { type, pendingPinReveal: false };
      this.pin = type === 'pin' ? passcode : null;
      this.lastActiveAt = Date.now();
      await this.persistSession();
      return this.state();
    });
  }

  async lock({ manual = false } = {}) {
    return this.enqueue(async () => {
      await this.init();
      if (manual) {
        this.resetWipe();
        this.generation++;
        this.lastActiveAt = 0;
        await this.clearSession();
      } else if (this.isUnlocked()) await this.autoLock();
      return this.state();
    });
  }

  async mutate(task) {
    return this.enqueue(async () => {
      await this.init();
      if (!this.isUnlocked() || this.maybeExpire()) {
        if (this.isUnlocked()) await this.autoLock();
        throw new VaultError('LOCKED', 'TOTPly locked. Unlock it to continue.');
      }
      const candidate = structuredClone(this.payload);
      const outcome = await task(candidate);
      if (outcome?.unchanged) return outcome.value;
      candidate.updatedAt = new Date().toISOString();
      const sealed = await sealVault(this.record, this.key, candidate);
      await writeVaultRecord(sealed);
      this.record = sealed;
      this.payload = candidate;
      if (task.name !== 'quiet') await this.persistSession();
      return outcome?.value;
    });
  }

  saveAccount(input, accountId = null) {
    return this.mutate((payload) => {
      const fields = normalizeAccountInput(input);
      const index = accountId ? payload.accounts.findIndex((account) => account.id === accountId) : -1;
      if (accountId && index < 0) throw new VaultError('NOT_FOUND', 'That account no longer exists.');
      let secret;
      if (index >= 0) {
        secret = fields.secret ?? payload.accounts[index].secret;
        if (payload.accounts[index].secret !== secret) validateSecret(secret);
      } else {
        validateSecret(fields.secret);
        secret = fields.secret;
        if (payload.accounts.length >= 400) throw new VaultError('VAULT_FULL', 'This vault has reached its 400-account limit.');
      }
      delete fields.secret;
      const now = new Date().toISOString();
      if (index >= 0) {
        // An omitted secret or custom icon preserves the existing value.
        const old = payload.accounts[index];
        const updated = { ...old, ...fields, icon: fields.icon || old.icon, secret, updatedAt: now };
        if (JSON.stringify(old) === JSON.stringify(updated)) return { unchanged: true, value: { id: old.id } };
        payload.accounts[index] = updated;
        return { value: { id: old.id } };
      }
      const account = { id: crypto.randomUUID(), ...fields, secret, favorite: false, createdAt: now, updatedAt: now };
      payload.accounts.push(account);
      return { value: { id: account.id } };
    });
  }

  deleteAccount(id) {
    return this.mutate((payload) => {
      const before = payload.accounts.length;
      payload.accounts = payload.accounts.filter((account) => account.id !== id);
      if (payload.accounts.length === before) throw new VaultError('NOT_FOUND', 'That account no longer exists.');
      payload.pendingDrafts = [];
      return { value: true };
    });
  }

  favoriteAccount(id) {
    return this.mutate((payload) => {
      const account = payload.accounts.find((item) => item.id === id);
      if (!account) throw new VaultError('NOT_FOUND', 'That account no longer exists.');
      account.favorite = !account.favorite;
      account.updatedAt = new Date().toISOString();
      return { value: account.favorite };
    });
  }

  updateSettings(input) {
    return this.mutate((payload) => {
      const settings = normalizeSettings({ ...payload.settings, ...input });
      settings.lockMode = payload.settings.lockMode;
      if (settings.detection && !this.pendingDetectionGrant) throw new VaultError('INVALID_FORMAT', 'Grant website access before enabling detection.');
      payload.settings = settings;
      if (settings.autoLockMs === 30_000 || settings.autoLockMs === 60_000) {
        // Sub-minute idle expiry is also enforced by background alarms in addition to the UI clock.
        this.generation++;
      }
      return { value: { ...settings } };
    });
  }

  addTrustedSite(site) {
    return this.mutate((payload) => {
      if (site !== siteFromInput(site)) throw new VaultError('INVALID_FORMAT', 'Enter a valid website domain.');
      if (!payload.trustedSites.includes(site)) {
        if (payload.trustedSites.length >= 100) throw new VaultError('VAULT_FULL', 'You can trust up to 100 websites.');
        payload.trustedSites.push(site);
      }
      return { value: payload.trustedSites };
    });
  }

  removeTrustedSite(site) {
    return this.mutate((payload) => {
      payload.trustedSites = payload.trustedSites.filter((item) => item !== site);
      return { value: payload.trustedSites };
    });
  }

  async changePasscode(current, replacement, type = 'password') {
    if (typeof current !== 'string' || !current.length || current.length > 256) throw new VaultError('INVALID_CREDENTIAL', 'Enter your current passcode.');
    validateCredential(replacement, type);
    return this.enqueue(async () => {
      await this.init();
      if (!this.isUnlocked() || this.maybeExpire()) throw new VaultError('LOCKED', 'Unlock TOTPly to continue.');
      // Verify against the ciphertext, not by comparing JS strings.
      let verified;
      try { verified = await unlockVault(this.record, current); } catch { throw new VaultError('INVALID_CREDENTIAL', 'Your current passcode is incorrect.'); }
      verified.rawKey.fill(0);
      const next = structuredClone(verified.payload);
      next.settings.lockMode = type;
      next.updatedAt = new Date().toISOString();
      const sealed = await createVault(next, replacement, { type });
      await writeVaultRecord(sealed.record);
      this.resetWipe();
      this.record = sealed.record;
      this.payload = next;
      this.key = sealed.key;
      this.rawKey = sealed.rawKey;
      this.lockMeta = { type, pendingPinReveal: type === 'pin' };
      this.pin = type === 'pin' ? replacement : null;
      this.pinRevealUntil = Date.now() + 60_000;
      this.lastActiveAt = Date.now();
      this.generation++;
      await this.persistSession();
      return this.state();
    });
  }

  /** Returns an opaque PIN only once, inside the locally rendered extension page. */
  peekPin() {
    if (!this.isUnlocked() || this.lockMeta.type !== 'pin' || !this.lockMeta.pendingPinReveal || Date.now() > this.pinRevealUntil) return null;
    this.lockMeta.pendingPinReveal = false;
    this.pinRevealUntil = 0;
    return this.pin;
  }

  draftById(draftId) {
    if (!this.isUnlocked() || this.maybeExpire()) return null;
    return (this.payload.pendingDrafts ?? []).find((item) => item.draftId === draftId && Date.now() - item.detectedAt <= 10 * 60_000) ?? null;
  }

  addDraft(draft) {
    return this.mutate((payload) => {
      payload.pendingDrafts = payload.pendingDrafts.filter((item) => Date.now() - item.detectedAt < 10 * 60_000);
      const same = payload.pendingDrafts.find((item) => item.secret === draft.secret && item.issuer.toLocaleLowerCase() === draft.issuer.toLocaleLowerCase() && item.accountName.toLocaleLowerCase() === draft.accountName.toLocaleLowerCase());
      if (same) return { unchanged: true, value: same };
      if (payload.pendingDrafts.length >= 12) payload.pendingDrafts.shift();
      payload.pendingDrafts.push(draft);
      return { value: draft };
    });
  }

  dismissDraft(draftId, site) {
    return this.mutate((payload) => {
      const before = payload.pendingDrafts.length;
      payload.pendingDrafts = payload.pendingDrafts.filter((item) => !(item.draftId === draftId && item.site === site));
      if (payload.pendingDrafts.length === before) return { unchanged: true, value: 0 };
      return { value: before - payload.pendingDrafts.length };
    });
  }

  saveDraft(input, draftId, site) {
    return this.mutate((payload) => {
      const draft = payload.pendingDrafts.find((item) => item.draftId === draftId && item.site === site);
      if (!draft) throw new VaultError('EXPIRED', 'This setup offer expired or was already handled.');
      if (input?.secret) throw new VaultError('INVALID_FORMAT', 'Setup secrets cannot be replaced here. Add an account manually instead.');
      const fields = normalizeAccountInput({ algorithm: draft.algorithm, digits: draft.digits, period: draft.period, ...input, secret: undefined, site, icon: undefined });
      if (payload.accounts.length >= 400) throw new VaultError('VAULT_FULL', 'This vault has reached its 400-account limit.');
      const now = new Date().toISOString();
      const { source, hostname, draftId: ignoredDraftId, duplicateOf, detectedAt, ...parsed } = draft;
      const account = { id: crypto.randomUUID(), ...parsed, ...fields, secret: draft.secret, icon: '', notes: '', favorite: false, createdAt: now, updatedAt: now };
      payload.accounts.push(account);
      payload.pendingDrafts = payload.pendingDrafts.filter((item) => item !== draft);
      return { value: { id: account.id, draftId: draft.draftId, account: toPublicAccount(account) } };
    });
  }

  /** Resolve a code only for a matching, authenticated site/account. Secrets never leave the background. */
  codeForSite(site, accountId, { automatic = false } = {}) {
    return this.enqueue(async () => {
      await this.init();
      if (!this.isUnlocked()) throw new VaultError('LOCKED', 'Unlock TOTPly to fill a code.');
      if (this.maybeExpire()) { await this.autoLock(); throw new VaultError('LOCKED', 'TOTPly locked after inactivity.'); }
      const settings = this.payload.settings;
      if (settings.autofill === 'off') throw new VaultError('DISABLED', 'Autofill is turned off.');
      const candidates = this.payload.accounts.filter((account) => account.site === site);
      let account;
      if (automatic) {
        if (settings.autofill !== 'trusted' || !this.payload.trustedSites.includes(site) || candidates.length !== 1) throw new VaultError('APPROVAL_REQUIRED', 'Choose an account before filling.');
        account = candidates[0];
      } else {
        account = candidates.find((item) => item.id === accountId);
        if (!account) throw new VaultError('APPROVAL_REQUIRED', 'Choose a saved account for this website.');
      }
      const generated = await generateTotp(account);
      return { account: toPublicAccount(account), ...generated, digits: generated.code.length };
    });
  }

  exportBackup() {
    return this.enqueue(async () => {
      await this.init();
      if (!this.isUnlocked() || this.maybeExpire()) throw new VaultError('LOCKED', 'Unlock TOTPly to export a backup.');
      return cleanBackupAccounts(this.payload.accounts);
    });
  }

  importBackup(plainAccounts) {
    const checked = cleanBackupAccounts(plainAccounts);
    return this.mutate((payload) => {
      const before = payload.accounts.length;
      const result = restoreAccounts(payload, checked, { preferNewVault: before === 0 });
      return { value: { added: result.added, skipped: result.skipped } };
    });
  }
}

function validateSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 16 || !/^[A-Z2-7]+$/.test(secret)) throw new VaultError('INVALID_FORMAT', 'Enter a valid base32 secret (at least 16 characters).');
}
