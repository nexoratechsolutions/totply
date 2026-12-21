import { api } from '../shared/browser.js';
import { ALL_SITES_ORIGINS, CONTENT_MESSAGES, EVENTS, UI_MESSAGES, errorEnvelope, isExtensionPageSender } from '../shared/protocol.js';
import { logError } from '../shared/log.js';
import { VaultError } from '../crypto/webcrypto.js';
import { decryptBackup, encryptBackup } from '../crypto/backup.js';
import { toPublicAccount } from '../core/model.js';
import { generateTotp } from '../core/otp.js';
import { parseOtpauthUri } from '../core/otpauth.js';
import { isSecurePage, siteFromUrl } from '../core/domains.js';
import { VaultSession } from './vault.js';

/**
 * Policy boundary. Page scripts and content scripts never get the vault key or a
 * persisted secret. Short-lived, document-bound offers issue only a matching site's
 * current code. Background also owns all writes to the encrypted vault.
 */
const session = new VaultSession({
  sessionArea: api.storage.session,
  onAutoLock: () => notify(`locked-${crypto.randomUUID()}`, EVENTS.LOCKED, 'Vault locked after inactivity.', true),
});
const prefs = {
  data: { lockType: 'password', notifications: true, detection: false, autofill: 'ask', setupPending: 0 },
  async load() {
    try {
      const saved = (await api.storage.local.get('totply.prefs'))['totply.prefs'];
      if (saved) this.data = { ...this.data, ...saved };
    } catch { /* Safe defaults remain in memory. */ }
  },
  async save(patch) {
    this.data = { ...this.data, ...patch };
    try { await api.storage.local.set({ 'totply.prefs': this.data }); } catch { /* Vault is unaffected by preference errors. */ }
    await updateBadge();
  },
};

// Extension pages can live in a browser tab (options, and popup opened as a review tab),
// so a populated sender.tab is not a page-origin signal. Trust only our own extension origin.
const extensionBase = api.runtime.getURL('');
const fromUi = (sender) => isExtensionPageSender(sender, { extensionId: api.runtime.id, extensionBase });
const isLocked = (now = Date.now()) => !session.isUnlocked() || session.maybeExpire(now);
const documents = new Map();
const offers = new Map();

/** Failed attempts are rate-limited in the background and survive a service-worker restart. */
const authGuard = {
  failures: 0,
  async check() {
    const saved = (await api.storage.local.get('totply.guard'))['totply.guard'];
    if (!saved) return;
    const remaining = (saved.blockedUntil ?? 0) - Date.now();
    if (remaining > 0) throw new VaultError('RATE_LIMITED', `Too many attempts. Try again in ${Math.ceil(remaining / 1000)} seconds.`);
    if (Date.now() >= saved.blockedUntil) this.failures = saved.failures >= 5 ? saved.failures : 0;
  },
  async failed() {
    this.failures++;
    const delay = this.failures >= 5 ? Math.min(300_000, 15_000 * 2 ** (this.failures - 5)) : 0;
    await api.storage.local.set({ 'totply.guard': { failures: this.failures, blockedUntil: Date.now() + delay } }).catch(() => {});
    if (delay) throw new VaultError('RATE_LIMITED', `Too many attempts. Try again in ${Math.ceil(delay / 1000)} seconds.`);
  },
  async passed() { this.failures = 0; await api.storage.local.remove('totply.guard').catch(() => {}); },
};

function locationOf(url) {
  try { const parsed = new URL(url); return parsed.pathname + parsed.search; } catch { return null; }
}

async function updateBadge() {
  try {
    await api.action.setBadgeBackgroundColor({ color: '#94643A' });
    await api.action.setBadgeText({ text: prefs.data.notifications && session.record && !session.isUnlocked() && prefs.data.setupPending > 0 ? String(Math.min(9, prefs.data.setupPending)) : '' });
    await api.action.setTitle({ title: 'TOTPly - your smart TOTP authenticator' });
  } catch { /* Badge is an optional enhancement. */ }
}

async function notify(id, title, message, required = false) {
  if (!required && !prefs.data.notifications) return;
  try { await api.notifications?.create(id, { type: 'basic', iconUrl: api.runtime.getURL('icons/128.png'), title, message }); } catch { /* Notifications are best-effort. */ }
}

async function ensureScripts() {
  try {
    const wanted = prefs.data.detection === true && await api.permissions.contains({ origins: ALL_SITES_ORIGINS });
    const existing = await api.scripting.getRegisteredContentScripts({ ids: ['totply-page'] });
    if (!wanted) {
      if (existing.length) await api.scripting.unregisterContentScripts({ ids: ['totply-page'] });
      return false;
    }
    if (!existing.length) await api.scripting.registerContentScripts([{ id: 'totply-page', matches: [...ALL_SITES_ORIGINS], js: ['content.js'], runAt: 'document_idle', persistAcrossSessions: false, allFrames: false }]);
    return true;
  } catch { return false; }
}

async function injectExistingTabs() {
  if (!(await ensureScripts())) return;
  const tabs = await api.tabs.query({ url: [...ALL_SITES_ORIGINS] });
  await Promise.allSettled(tabs.filter((tab) => isSecurePage(tab.url) && !tab.discarded).map((tab) => api.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] })));
}

async function snapshot() {
  if (session.maybeExpire()) await session.enqueue(async () => { if (session.maybeExpire()) await session.autoLock(); });
  return { ...session.state(), prefs: { ...prefs.data }, extensionId: api.runtime.id, version: api.runtime.getManifest().version };
}

async function publish() {
  const snap = await snapshot();
  for (const doc of documents.values()) {
    try { await api.tabs.sendMessage(doc.tabId, { type: 'bg.keys', snapshot: { ...snap, generation: session.generation } }); } catch { /* Closed or navigated tab. */ }
  }
  if (snap.unlocked) await prefs.save({ lockType: session.lockMeta.type, detection: snap.settings.detection, autofill: snap.settings.autofill, notifications: snap.settings.notifications });
  await updateBadge();
}

async function expire() {
  await session.enqueue(async () => { if (session.maybeExpire()) await session.autoLock(); });
  await prefs.save({ setupPending: 0 });
  await publish();
}

function docKey(sender) { return `${sender.tab?.id}:${sender.documentId ?? ''}`; }
function requireBinding(sender) {
  if (!sender.tab?.id || sender.frameId !== 0 || !isSecurePage(sender.url)) throw new VaultError('UNAVAILABLE', 'This page is not eligible for TOTPly.');
  const binding = documents.get(docKey(sender));
  if (!binding || binding.origin !== new URL(sender.url).origin) throw new VaultError('STALE', 'Refresh this page to reconnect TOTPly.');
  if (!isSecurePage(sender.url) || siteFromUrl(sender.url)?.site !== binding.site) throw new VaultError('STALE', 'Refresh this page to reconnect TOTPly.');
  return binding;
}

async function createOffer(binding, { automatic = false } = {}) {
  const matches = session.payload.accounts.filter((account) => account.site === binding.site);
  if (!matches.length) return null;
  if (automatic && !(matches.length === 1 && prefs.data.autofill === 'trusted' && session.payload.trustedSites.includes(binding.site))) automatic = false;
  const tab = await api.tabs.get(binding.tabId).catch(() => null);
  if (!tab?.url) return null;
  offers.set(binding.offerId, {
    id: binding.offerId, kind: 'fill', tabId: binding.tabId, documentId: binding.documentId,
    site: binding.site, origin: binding.origin, path: locationOf(tab.url), hostname: binding.hostname,
    automatic, explicit: false, accountId: automatic ? matches[0].id : null,
    expiresAt: Date.now() + 5 * 60_000, hostChanged: false,
  });
  return { offerId: binding.offerId, fillId: binding.offerId, autofill: automatic ? 'automatic' : 'ask', accounts: matches.map(toPublicAccount) };
}

function publicDraft(draft) {
  return { draftId: draft.draftId, issuer: draft.issuer, accountName: draft.accountName, site: draft.site, hostname: draft.hostname, source: draft.source, detectedAt: draft.detectedAt, duplicateOf: draft.duplicateOf ?? null };
}

function draftUri(draft) {
  const query = new URLSearchParams({ secret: draft.secret, issuer: draft.issuer });
  if (draft.algorithm !== 'SHA1') query.set('algorithm', draft.algorithm);
  if (draft.digits !== 6) query.set('digits', String(draft.digits));
  if (draft.period !== 30) query.set('period', String(draft.period));
  return `otpauth://totp/${encodeURIComponent(draft.issuer + (draft.accountName ? `:${draft.accountName}` : ''))}?${query.toString()}`;
}

async function handlePage(message, sender) {
  if (message.type === 'totply.permission') {
    return { granted: Boolean(sender.tab?.id && sender.frameId === 0 && isSecurePage(sender.url) && await api.permissions.contains({ origins: [sender.url] })) };
  }
  if (message.type === 'totply.hello') {
    if (!sender.tab?.id || sender.frameId !== 0 || !isSecurePage(sender.url) || !(await api.permissions.contains({ origins: [sender.url] }))) return { ok: false, error: { code: 'UNAVAILABLE', message: 'TOTPly is not available on this page.' } };
    if (!prefs.data.detection) return { mode: 'off' };
    if (!documents.has(docKey(sender))) documents.set(docKey(sender), { tabId: sender.tab.id, documentId: sender.documentId ?? '', site: siteFromUrl(sender.url).site, hostname: new URL(sender.url).hostname, origin: new URL(sender.url).origin, path: locationOf(sender.url), offerId: crypto.randomUUID() });
    const snap = await snapshot();
    return { mode: snap.unlocked ? 'detect' : 'locked', hasVault: Boolean(session.record), lockType: session.lockMeta.type, notifications: prefs.data.notifications, documentId: sender.documentId ?? '', tabId: sender.tab.id, settings: snap.settings };
  }
  const binding = requireBinding(sender);
  if (!(await api.permissions.contains({ origins: [sender.url] }))) return { mode: 'off' };
  if (!prefs.data.detection && !['totply.bye', 'fill.cancel', 'fill.result', 'totply.open'].includes(message.type)) return { mode: 'off' };
  if (message.type === 'vault.unlock') return await handleUi(message);
  if (message.type === 'totply.bye') {
    documents.delete(docKey(sender));
    offers.delete(binding.offerId);
    return {};
  }
  if (message.type === 'totply.open') {
    const tab = await api.tabs.get(binding.tabId);
    if (tab.url && new URL(tab.url).origin !== binding.origin) throw new VaultError('EXPIRED', 'The page changed.');
    if (message.view === 'unlock') await api.tabs.create({ url: api.runtime.getURL('popup.html?unlock=1') });
    else if (message.view === 'review') {
      if (isLocked()) { await api.tabs.create({ url: api.runtime.getURL(`popup.html?review=${encodeURIComponent(message.draftId)}`) }); return {}; }
      const draft = session.draftById(message.draftId);
      if (!draft || draft.site !== binding.site) throw new VaultError('EXPIRED', 'That setup offer expired.');
      await api.tabs.create({ url: api.runtime.getURL(`popup.html?review=${encodeURIComponent(draft.draftId)}`) });
    } else throw new VaultError('UNAVAILABLE', 'Unsupported request.');
    return {};
  }
  if (message.type === 'totply.preview') {
    await notify(`preview-${crypto.randomUUID()}`, EVENTS.SETUP_DETECTED, 'Would you like to save this account? Open TOTPly to review and save.');
    return {};
  }
  if (isLocked()) {
    if (session.maybeExpire()) await expire();
    return { mode: 'locked', autofill: 'locked', hasVault: Boolean(session.record), lockType: session.lockMeta.type, unlockRequired: true };
  }
  switch (message.type) {
    case 'totply.resume': return { ...await snapshot(), generation: session.generation, mode: 'detect' };
    case 'fill.detect': {
      const snap = await snapshot();
      if (!snap.unlocked || snap.settings.autofill === 'off') return { autofill: 'off' };
      const automatic = snap.accounts.filter((a) => a.site === binding.site).length === 1 && snap.settings.autofill === 'trusted' && snap.trustedSites.includes(binding.site);
      const offer = await createOffer(binding, { automatic });
      return offer ?? { autofill: 'off' };
    }
    case 'fill.choose': {
      if (message.accountId !== null && typeof message.accountId !== 'string') throw new VaultError('APPROVAL_REQUIRED', 'Choose a saved account.');
      let offer = offers.get(binding.offerId);
      if (!offer || offer.tabId !== binding.tabId || offer.documentId !== binding.documentId || offer.expiresAt <= Date.now() || offer.hostChanged) {
        throw new VaultError('EXPIRED', 'This fill prompt expired. Refresh and try again.');
      }
      const match = session.payload.accounts.find((account) => account.id === message.accountId && account.site === binding.site);
      if (!match) throw new VaultError('APPROVAL_REQUIRED', 'Choose an account saved for this website.');
      if (offer.automatic) {
        if (offer.accountId !== match.id) throw new VaultError('APPROVAL_REQUIRED', 'Refresh this page to choose a different account.');
      } else { offer.accountId = match.id; offer.automatic = false; offer.explicit = true; }
      return { fillId: offer.id, account: toPublicAccount(match) };
    }
    case 'fill.cancel': {
      const offer = offers.get(binding.offerId);
      if (offer && offer.tabId === binding.tabId && offer.documentId === binding.documentId) offers.delete(binding.offerId);
      return {};
    }
    case 'fill.code': {
      const offer = offers.get(binding.offerId);
      const tab = await api.tabs.get(binding.tabId);
      const currentPath = tab.url ? locationOf(tab.url) : null;
      if (!offer || !tab.url || tab.url !== sender.url || offer.tabId !== binding.tabId || offer.documentId !== binding.documentId || offer.site !== binding.site || offer.origin !== binding.origin || currentPath !== offer.path || offer.expiresAt <= Date.now() || offer.hostChanged || offer.accountId !== message.accountId || offer.automatic !== Boolean(message.automatic)) {
        throw new VaultError('EXPIRED', 'This fill offer expired. Detect the field again.');
      }
      if (offer.automatic && !(await isTrusted(offer))) { offers.delete(offer.id); return { mode: 'locked', unlockRequired: true }; }
      const code = await session.codeForSite(binding.site, offer.accountId, { automatic: offer.automatic });
      // Keep a short, bounded refresh window for an already-approved field. Never persist the code.
      offer.expiresAt = Date.now() + 5 * 60_000;
      return code;
    }
    case 'fill.result': {
      if (message.filled) await notify(`filled-${crypto.randomUUID()}`, EVENTS.CODE_FILLED, `${binding.hostname} • Nothing was submitted.`);
      return {};
    }
    case 'setup.candidate': {
      const parsed = parseOtpauthUri(message.uri, session.payload.settings);
      if (typeof message.uri !== 'string' || !message.uri.startsWith('otpauth://')) throw new VaultError('INVALID_FORMAT', 'Only otpauth setup codes are supported.');
      const matches = (account) => account.secret === parsed.secret && account.issuer.toLocaleLowerCase() === parsed.issuer.toLocaleLowerCase();
      const existing = session.payload.accounts.find(matches);
      if (existing) return { existing: toPublicAccount(existing) };
      const draft = { ...parsed, draftId: crypto.randomUUID(), site: binding.site, hostname: binding.hostname, source: message.source === 'manual' ? 'manual' : 'qr', detectedAt: Date.now() };
      const stored = await session.addDraft(draft);
      const pending = (await session.maybeExpire()) ? [] : session.payload.pendingDrafts;
      const offer = pending.find((item) => matches(item));
      if (offer && !offer.notified) {
        offer.notified = true;
        // The draft notification is security-relevant to the user's explicit setup.
        await notify(`setup-${offer.draftId}`, EVENTS.SETUP_DETECTED, 'Would you like to save this account? Open TOTPly to review and save.');
      }
      return { existing: null, draft: offer ? publicDraft(offer) : publicDraft(stored) };
    }
    case 'setup.dismiss': {
      await session.dismissDraft(message.draftId, binding.site);
      offers.delete(binding.offerId);
      return {};
    }
    default: throw new VaultError('UNAVAILABLE', 'Unsupported page request.');
  }
}

async function isTrusted(offer) {
  if (isLocked()) { if (session.maybeExpire()) await expire(); return false; }
  const settings = session.payload.settings;
  return !!settings.detection && settings.autofill === 'trusted' && session.payload.trustedSites.includes(offer.site)
    && session.payload.accounts.filter((account) => account.site === offer.site).length === 1 && offer.accountId === session.payload.accounts.find((account) => account.site === offer.site)?.id;
}

async function handleUi(message) {
  switch (message.type) {
    case 'app.snapshot': return await snapshot();
    case 'vault.create': {
      if (message.settings?.detection) throw new VaultError('INVALID_FORMAT', 'Enable website detection after creating your vault.');
      const state = await session.create(message.passcode, { type: message.lockType, settings: { ...message.settings, detection: false, autofill: 'ask' } });
      await publish();
      return state;
    }
    case 'vault.unlock': {
      if (session.isUnlocked() && !session.maybeExpire()) return session.state();
      await authGuard.check();
      const generation = session.generation;
      let state;
      try { state = await session.unlock(message.passcode); } catch (error) { if (error.code === 'INVALID_CREDENTIAL') await authGuard.failed(); throw error; }
      await authGuard.passed();
      if (session.generation !== generation) {
        await publish();
        await notify(`unlocked-${crypto.randomUUID()}`, EVENTS.UNLOCKED, 'Your vault is unlocked. Codes stay in this browser.');
      }
      return state;
    }
    case 'vault.lock': {
      const lockType = session.lockMeta.type;
      await session.lock({ manual: true });
      prefs.data.lockType = lockType;
      offers.clear();
      await notify(`locked-${crypto.randomUUID()}`, EVENTS.LOCKED, 'Your vault is locked. Codes and secrets are protected.', true);
      await publish();
      return await snapshot();
    }
    case 'vault.touch': {
      if (session.maybeExpire()) await expire();
      else if (session.isUnlocked()) await session.touch(Date.now(), true);
      return { expiresAt: session.isUnlocked() ? session.lastActiveAt + session.payload.settings.autoLockMs : null, locked: isLocked() };
    }
    case 'vault.changePasscode': {
      await authGuard.check();
      let state;
      try { state = await session.changePasscode(message.current, message.replacement, message.lockType); } catch (error) { if (error.code === 'INVALID_CREDENTIAL') await authGuard.failed(); throw error; }
      await authGuard.passed();
      await publish();
      return state;
    }
    case 'vault.peekPin': return await session.enqueue(() => session.peekPin());
    case 'draft.get': {
      if (session.maybeExpire()) await expire();
      const draft = await session.enqueue(() => session.draftById(message.draftId));
      if (!draft || Date.now() - draft.detectedAt > 10 * 60_000) {
        if (draft) { await session.dismissDraft(draft.draftId, draft.site); await publish(); }
        throw new VaultError('EXPIRED', 'This setup offer expired. Start the website setup again to detect it.');
      }
      return { draft: publicDraft(draft), uri: draftUri(draft), digits: draft.digits, period: draft.period, algorithm: draft.algorithm };
    }
    case 'draft.discard-all': {
      await session.enqueue(async () => {
        if (!session.isUnlocked() || session.maybeExpire()) throw new VaultError('LOCKED', 'Unlock TOTPly first.');
        for (const draft of [...session.payload.pendingDrafts]) await session.dismissDraft(draft.draftId, draft.site);
      });
      await prefs.save({ setupPending: 0 });
      await publish();
      return true;
    }
    case 'account.save': {
      let result;
      if (message.draftId) {
        if (message.account?.site !== message.site) throw new VaultError('INVALID_FORMAT', 'The account does not match this setup.');
        result = await session.saveDraft(message.account, message.draftId, message.site);
      } else {
        if (message.accountId) {
          const existing = session.payload.accounts.find((account) => account.id === message.accountId);
          if (!existing) throw new VaultError('NOT_FOUND', 'That account no longer exists.');
          if (!message.account.icon && existing.icon && message.keepIcon !== true) message.account.icon = existing.icon;
        }
        result = await session.saveAccount(message.account, message.accountId ?? null);
      }
      await session.touch(Date.now());
      await publish();
      await notify(`saved-${crypto.randomUUID()}`, EVENTS.ACCOUNT_SAVED, `${String(message.account.issuer).slice(0, 80)} is encrypted in your local vault.`);
      return result;
    }
    case 'account.delete': {
      await session.deleteAccount(message.id);
      offers.clear();
      await publish();
      return true;
    }
    case 'account.favorite': {
      const favorite = await session.favoriteAccount(message.id);
      await publish();
      return favorite;
    }
    case 'settings.update': {
      const requested = message.settings ?? {};
      if (requested.detection === true) {
        const granted = await api.permissions.contains({ origins: ALL_SITES_ORIGINS });
        if (!granted) throw new VaultError('PERMISSION_REQUIRED', 'Grant website access before enabling detection.');
      }
      session.pendingDetectionGrant = true;
      let settings;
      try { settings = await session.updateSettings(requested); } finally { session.pendingDetectionGrant = false; }
      await session.touch(Date.now());
      await publish();
      if (settings.detection) await injectExistingTabs();
      else await ensureScripts();
      return settings;
    }
    case 'trusted.add': {
      const sites = await session.addTrustedSite(message.site);
      await session.touch(Date.now());
      await publish();
      return sites;
    }
    case 'trusted.remove': {
      const sites = await session.removeTrustedSite(message.site);
      await session.touch(Date.now());
      await publish();
      return sites;
    }
    case 'backup.export': {
      const accounts = await session.exportBackup();
      await session.touch(Date.now());
      return JSON.stringify(await encryptBackup(accounts, message.passphrase));
    }
    case 'backup.import': {
      if (isLocked()) throw new VaultError('LOCKED', 'Unlock the destination vault first.');
      const decrypted = await decryptBackup(message.text, message.passphrase);
      const counts = await session.importBackup(decrypted.accounts);
      await session.touch(Date.now());
      offers.clear();
      await publish();
      return counts;
    }
    case 'backup.preview': {
      if (isLocked()) throw new VaultError('LOCKED', 'Unlock the destination vault first.');
      const decrypted = await decryptBackup(message.text, message.passphrase);
      return await session.enqueue(() => {
        if (isLocked()) throw new VaultError('LOCKED', 'TOTPly locked. Unlock it to continue.');
        const fingerprint = (a) => [a.secret, a.issuer.toLocaleLowerCase(), a.accountName.toLocaleLowerCase(), a.site].join('|');
        const existing = new Set(session.payload.accounts.map(fingerprint));
        const pending = new Set();
        const format = (item) => ({ id: item.id, issuer: item.issuer, accountName: item.accountName, site: item.site, algorithm: item.algorithm, digits: item.digits, period: item.period, notes: item.notes, icon: item.icon });
        return { accounts: decrypted.accounts.map(format), newCount: decrypted.accounts.filter((item) => { const key = fingerprint(item); if (existing.has(key) || pending.has(key)) return false; pending.add(key); return true; }).length, duplicateCount: decrypted.accounts.filter((item) => existing.has(fingerprint(item))).length };
      });
    }
    case 'fill.active': {
      if (isLocked()) throw new VaultError('LOCKED', 'Unlock TOTPly to fill a code.');
      const [tab] = await api.tabs.query({ active: true, currentWindow: true });
      const site = tab?.url ? siteFromUrl(tab.url)?.site : null;
      const account = session.payload.accounts.find((item) => item.id === message.accountId && item.site === site);
      if (!tab?.id || !account || !(await api.permissions.contains({ origins: [tab.url] }))) throw new VaultError('UNAVAILABLE', 'This account is not linked to the current website.');
      const response = await api.tabs.sendMessage(tab.id, { type: 'popup.fill', accountId: account.id });
      if (response?.formSubmitted) await notify(`filled-${crypto.randomUUID()}`, EVENTS.CODE_FILLED, `${site} • Nothing was submitted by TOTPly.`, false);
      if (!response?.ok) throw new VaultError('UNAVAILABLE', 'No verification field was found. Open the login or verification step and try again.');
      return true;
    }
    default: throw new VaultError('UNAVAILABLE', 'Unsupported extension request.');
  }
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string' || sender.id !== api.runtime.id) return;
  const uiSender = fromUi(sender);
  const respondError = (error) => {
    sendResponse(errorEnvelope(error));
    // Log after responding so diagnostics never delay or block the request path.
    void logError('background', error, { type: message.type });
  };
  if (uiSender && message.type === 'totply.generate') {
    Promise.resolve().then(async () => {
      if (isLocked()) { if (session.maybeExpire()) await expire(); throw new VaultError('LOCKED', 'Unlock TOTPly to view codes.'); }
      const ids = Array.isArray(message.ids) ? message.ids.slice(0, 2) : [];
      const now = Date.now();
      const codes = [];
      for (const id of ids) {
        const account = session.payload.accounts.find((item) => item.id === id);
        if (!account) throw new VaultError('NOT_FOUND', 'That account no longer exists.');
        codes.push({ id, ...await generateTotp(account, now) });
      }
      return { now, codes };
    }).then((data) => sendResponse({ ok: true, data })).catch(respondError);
    return true;
  }
  if (uiSender) {
    if (!UI_MESSAGES.has(message.type)) return;
    Promise.resolve().then(() => handleUi(message)).then((data) => sendResponse({ ok: true, data })).catch(respondError);
    return true;
  }
  // An extension-page message rejected by the sender check would otherwise fail silently.
  if (UI_MESSAGES.has(message.type) && !CONTENT_MESSAGES.has(message.type)) {
    void logError('background', new Error('Extension page message rejected by sender check.'), { type: message.type, frameId: sender.frameId ?? null, url: sender.url ?? null });
    return;
  }
  if (!CONTENT_MESSAGES.has(message.type)) return;
  Promise.resolve().then(() => handlePage(message, sender)).then((data) => sendResponse({ ok: true, data })).catch(respondError);
  return true;
});

api.runtime.onConnect.addListener((port) => {
  const sender = port.sender;
  if (port.name !== 'totply-document' || !sender?.tab?.id || sender.frameId !== 0 || !isSecurePage(sender.url) || sender.id !== api.runtime.id) return;
  const doc = documents.get(docKey(sender));
  if (!doc || doc.origin !== new URL(sender.url).origin) { port.disconnect(); return; }
  port.onMessage.addListener((message) => {
    try {
      const offer = offers.get(doc.offerId);
      if (message?.type === 'totply.activity') {
        if (!isLocked()) session.touch(Date.now(), true).catch(() => {});
        if (offer && !offer.hostChanged && offer.expiresAt > Date.now()) offer.expiresAt = Date.now() + 5 * 60_000;
      } else if (message?.type === 'totply.location') {
        const currentPath = locationOf(sender.url);
        if (typeof message.path === 'string' && message.path !== doc.path) {
          doc.path = message.path.slice(0, 1200);
          // Start a fresh offer on a new SPA route; never carry an old approval or code across routes.
          if (offer) offers.delete(doc.offerId);
        }
      }
    } catch { /* A disconnected frame has no active document. */ }
  });
  port.onDisconnect.addListener(() => { offers.delete(doc.offerId); });
});

api.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url) return;
  for (const doc of documents.values()) if (doc.tabId === tabId) {
    const next = locationOf(change.url);
    if (next && next !== doc.path) { doc.path = next; offers.delete(doc.offerId); }
  }
  for (const [id, offer] of offers) {
    if (offer.tabId === tabId) {
      offer.hostChanged = true;
      if (change.status === 'loading') offers.delete(id);
    }
  }
});

api.tabs.onRemoved.addListener((tabId) => {
  for (const [key, doc] of documents) if (doc.tabId === tabId) documents.delete(key);
  for (const [id, offer] of offers) if (offer.tabId === tabId) offers.delete(id);
});

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'totply-lock-check') return;
  session.enqueue(async () => {
    await session.init();
    if (session.maybeExpire()) {
      await session.autoLock();
      offers.clear();
      await expire();
    }
    if (session.lockMeta.type === 'pin' && session.lockMeta.pendingPinReveal && Date.now() > session.pinRevealUntil) {
      session.lockMeta.pendingPinReveal = false;
      session.pin = null;
    }
    for (const [id, offer] of offers) if (offer.expiresAt <= Date.now() || offer.hostChanged) offers.delete(id);
  }).catch(() => {});
});

api.permissions.onRemoved.addListener(async () => {
  offers.clear();
  await session.enqueue(async () => { if (session.isUnlocked() && !session.maybeExpire()) await session.updateSettings({ detection: false, autofill: 'off' }); });
  await prefs.save({ detection: false, autofill: 'off', setupPending: 0 });
  await ensureScripts();
  await publish();
});
api.permissions.onAdded?.addListener(() => { if (prefs.data.detection) injectExistingTabs().catch(() => {}); });
api.runtime.onInstalled.addListener(async () => { await prefs.load(); await updateBadge(); await ensureScripts(); });
api.runtime.onStartup.addListener(() => { session.resetWipe(); });
api.notifications.onClicked.addListener(() => { api.runtime.openOptionsPage().catch(() => {}); });
api.runtime.onSuspend.addListener(() => { offers.clear(); session.resetWipe(); });
api.commands?.onCommand.addListener(async (command) => {
  try {
    if (command === 'lock-vault') {
      if (session.isUnlocked()) {
        await session.lock({ manual: true });
        offers.clear();
        await prefs.save({ setupPending: 0 });
        await publish();
      }
    } else if (command === 'quick-fill') {
      const [tab] = await api.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !isSecurePage(tab.url)) return;
      const site = siteFromUrl(tab.url)?.site;
      const matches = session.state().accounts?.filter((account) => account.site === site) ?? [];
      if (isLocked() || matches.length !== 1 || prefs.data.autofill !== 'trusted' || !session.payload.trustedSites.includes(site)) return;
      const result = await api.tabs.sendMessage(tab.id, { type: 'popup.fill', accountId: matches[0].id });
      if (result?.ok && !result.formSubmitted) await notify(`filled-${crypto.randomUUID()}`, EVENTS.CODE_FILLED, `${site} • Nothing was submitted.`);
    } else if (command === '_execute_action') await api.action.openPopup?.();
  } catch { /* Shortcuts are best effort and never alter credentials on failure. */ }
});
// One coalesced timer for frequent lock checks. No recurring network activity.
api.alarms.create('totply-lock-check', { periodInMinutes: 0.5 });
prefs.load().then(async () => {
  await api.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
  await session.init();
  await ensureScripts();
}).catch(() => {});
