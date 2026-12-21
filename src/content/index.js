import { isEligibleUrl, siteFromUrl } from '../core/domains.js';
import { TotplyOverlay } from './ui.js';
import { extractManualSecret, findOtpTargets, findSplitWithoutMaxLength, inspectPage, isVisible, shouldIgnoreEditable } from './detect.js';
import { decodeQrPixels, localQrFromFile, validateOtpUri } from './qr.js';

/**
 * Isolated content script. Receives only public account metadata, approval offers
 * and short-lived codes for the exact current site. It has no vault access.
 * Never invokes submit/click/Enter, reads passwords, or sends network requests.
 */
(() => {
  if (globalThis.__totplyContentLoaded || !isEligibleUrl(location.href)) return;
  globalThis.__totplyContentLoaded = true;
  const ext = globalThis.browser ?? globalThis.chrome;
  const send = (message) => ext.runtime.sendMessage(message);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const sleep = (ms) => pause(ms);
  let running = false;
  let stopped = false;
  let generation = -1;
  let settings = { theme: 'system', hasVault: false, lockType: 'password', autofill: 'ask' };
  let target = null;
  let fill = null;
  let scanSeq = 0;
  let observer;
  let mutationTimer;
  let focusTimer;
  let setupTimer;
  let qrTimer;
  let codeTimer;
  let fillBusy = false;
  let scanBusy = false;
  let isTyping = false;
  let lastInputAt = 0;
  let lastHref = location.href;
  let dismissedFill = '';
  let seenSecrets = new Set();
  let dismissedSetup = new Set();
  let scanned = new WeakMap();
  let recentlyVisible = new WeakMap();
  let fillApprovedUntil = 0;
  let pageOwnedSubmit = false;
  let pillReopen = null;

  const binding = { documentId: '', tabId: 0, site: siteFromUrl(location.href)?.site ?? '', origin: location.origin, path: location.pathname + location.search };
  const overlay = new TotplyOverlay({
    theme: settings.theme,
    onDismiss: dismissOverlay,
    onTouch: userActive,
    onEnterPin: unlockOverlay,
    onAccountSelect: (accountId) => selectAccount(accountId),
    onReview: openReview,
    onOpen: openExtension,
    onFill: () => confirmFill(),
    onPillClick: () => pillReopen?.(),
  });
  const setPill = (text, hint, reopen) => { pillReopen = reopen ?? null; overlay.showPill({ text, hint }); };
  const clearPill = () => { pillReopen = null; overlay.hidePill(); };
  const hasField = (message) => typeof message === 'string' && message.length > 0 && message.length < 1000;
  const requestCode = () => send({ type: 'fill.code', fillId: fill.id, accountId: fill.selectedId, automatic: fill.auto, documentId: binding.documentId, tabId: binding.tabId, site: binding.site, origin: binding.origin });

  function currentSite() { return siteFromUrl(location.href)?.site; }
  function setTheme(theme) { overlay.updateTheme(theme); }

  function applySnapshot(data) {
    if (!data) return;
    if (data.settings) {
      const preferencesChanged = settings.autofill !== data.settings.autofill;
      settings = { ...settings, theme: data.settings.theme, autofill: data.settings.autofill, lockType: data.lockType };
      setTheme(settings.theme);
      if (preferencesChanged && fill?.auto && data.settings.autofill !== 'trusted') { invalidateFill(); overlay.close(); }
    }
    if (typeof data.hasVault === 'boolean') settings.hasVault = data.hasVault;
    if (typeof data.lockType === 'string') settings.lockType = data.lockType;
  }

  async function hello() {
    const response = await send({ type: 'totply.hello' });
    if (!response?.ok || stopped) return false;
    // Detection stays active while locked so the page can show the in-page unlock gate.
    running = response.data.mode === 'detect' || response.data.mode === 'locked';
    binding.documentId = response.data.documentId ?? '';
    binding.tabId = response.data.tabId ?? 0;
    applySnapshot(response.data);
    return true;
  }

  async function start() {
    try {
      restarted = true;
      if (!await hello()) return;
      observe();
      await scan({ setup: true, fill: true });
    } catch { /* Extension reloaded or permission changed; stop silently. */ }
  }
  let restarted = false;

  function stop(reason) {
    if (reason) { settings.autofill = 'off'; }
    running = false;
    clearPill();
    clearPageState();
    observer?.disconnect();
    observer = null;
    overlay.close();
  }

  function clearPageState() {
    scanSeq++;
    fillBusy = false;
    target = null;
    fill = null;
    fillApprovedUntil = 0;
    pageOwnedSubmit = false;
    clearTimeout(setupTimer); clearTimeout(qrTimer); clearTimeout(mutationTimer); clearTimeout(focusTimer);
    clearInterval(codeTimer);
    codeTimer = null;
    isTyping = false;
    clearPill();
  }

  function invalidateFill() {
    if (fill?.id) send({ type: 'fill.cancel', fillId: fill.id }).catch(() => {});
    fill = null;
    target = null;
    fillApprovedUntil = 0;
    clearInterval(codeTimer); codeTimer = null;
    clearPill();
  }

  function setFilledView(digits, split) {
    overlay.render('filled', { digits, split, canFill: false });
    // Grace period: if the user does not submit, a new code may refresh the same untouched boxes.
    fillApprovedUntil = Date.now() + 180000;
  }

  async function scan({ setup = false, fill: fillToo = false } = {}) {
    if (!running || stopped || document.hidden || document.visibilityState !== 'visible' || !hasField(location.href)) return;
    if (!(await permitted())) return;
    const context = inspectPage();
    if (fillToo && !fillBusy) {
      const next = findOtpTargets(document, context, { includeManualCode: false }) ?? findSplitWithoutMaxLength(document, context);
      target = next;
      if (next && !fill && settings.autofill !== 'off') await detectFill(next, context);
      else if (!next && fill) { invalidateFill(); if (overlay.view === 'fill' || overlay.view === 'filled') overlay.close(); }
    }
    if (setup && !fillBusy && overlay.view !== 'fill' && overlay.view !== 'filled') {
      clearTimeout(setupTimer);
      setupTimer = setTimeout(() => detectManual(context).catch(() => {}), 240);
      clearTimeout(qrTimer);
      qrTimer = setTimeout(() => detectWebQr(context).catch(() => {}), 480);
    }
  }

  async function permitted() {
    // chrome.permissions is not exposed to content scripts; ask the background to verify the current tab origin.
    try { const response = await send({ type: 'totply.permission' }); return Boolean(response?.ok && response.data?.granted); } catch { return false; }
  }

  async function unlockOverlay(passcode) {
    if (typeof passcode !== 'string' || !passcode.length || passcode.length > 256) return;
    const manuallyTriggered = overlay.state.autofill === true;
    overlay.render('locked', { ...overlay.state, busy: true, error: '' });
    try {
      const response = await send({ type: 'vault.unlock', passcode });
      if (!response?.ok) throw response?.error;
      // The background only returns public settings once authenticated. No secret ever enters this frame.
      generation = -1;
      await hello();
      overlay.close();
      await scan({ setup: true, fill: true });
      if (!running) return;
      if (manuallyTriggered) await showFillPrompt(true);
    } catch (error) {
      overlay.render('locked', { ...overlay.state, busy: false, error: error?.message ?? 'Unlock failed. Open TOTPly instead.' });
    }
  }

  async function openExtension() {
    const result = await send({ type: 'totply.open', view: 'unlock' });
    if (!result?.ok) throw result?.error ?? new Error('Open TOTPly from the toolbar.');
    overlay.close();
  }

  async function openReview(draft) {
    clearPill();
    const result = await send({ type: 'totply.open', view: 'review', draftId: draft.draftId });
    if (!result?.ok) throw result?.error ?? new Error('Open TOTPly to review this setup.');
    dismissedSetup.add(draft.draftId);
    overlay.close();
  }

  async function detectFill(found, context) {
    const site = currentSite();
    if (!site || dismissedFill === site || fillBusy || scanBusy) return;
    const current = findOtpTargets(document, context) ?? (found.kind === 'split' ? found : null);
    if (!current || !current.inputs.every((input) => input.isConnected && isVisible(input))) return;
    if (!hasField(binding.documentId)) return;
    let response;
    try { response = await send({ type: 'fill.detect', path: binding.path }); } catch { return; }
    if (!response?.ok || !running || site !== currentSite()) return;
    const data = response.data;
    if (data.mode === 'locked') {
      setPill('Vault locked', 'Verification field detected', () => overlay.render('locked', { hasVault: data.hasVault, lockType: data.lockType, autofill: true }));
      return;
    }
    if (data.autofill === 'off') { clearPill(); return; }
    if (!Array.isArray(data.accounts) || !data.fillId) return;
    if (!data.accounts.length) {
      setPill('Verification field detected', 'No linked account', () => overlay.render('empty', {}));
      return;
    }
    const fresh = findOtpTargets(document, inspectPage()) ?? (found.kind === 'split' ? findSplitWithoutMaxLength(document, inspectPage()) : null);
    if (!fresh || !fresh.inputs.every((input) => input.isConnected && document.contains(input))) return;
    target = fresh;
    fill = {
      id: data.fillId, site, auto: data.autofill === 'automatic' && data.accounts.length === 1,
      accounts: data.accounts, selectedId: data.accounts.length === 1 ? data.accounts[0].id : null,
      split: fresh.kind === 'split', previousValues: fresh.inputs.map((input) => input.value), lastCode: null,
    };
    setPill(fill.accounts.length === 1 ? '1 matching account' : `${fill.accounts.length} matching accounts`, 'Verification field detected', () => { if (fill) renderFill(); });
    if (fill.auto) await performAuto();
  }

  function renderFill(options = {}) {
    if (!fill) return;
    const selected = fill.accounts.find((account) => account.id === (options.selectedId ?? fill.selectedId));
    const code = fill.lastCode && selected && fill.lastCode.account.id === selected.id ? fill.lastCode.code : null;
    overlay.render('fill', { accounts: fill.accounts, selectedId: selected?.id ?? null, code, busy: fillBusy, error: options.error ?? '', newlyFilled: options.newlyFilled ?? false });
  }

  function showFillPrompt(reacquire = false) {
    if (!fill || overlay.active && overlay.view === 'fill') return;
    renderFill();
  }

  async function selectAccount(accountId) {
    if (!fill || fillBusy || typeof accountId !== 'string') return;
    fillBusy = true;
    let error = '';
    try {
      const approval = await send({ type: 'fill.choose', fillId: fill.id, accountId });
      if (!approval?.ok) throw approval?.error ?? new Error('Choose an account saved for this site.');
      fill.selectedId = approval.data.account.id;
      fill.lastCode = null;
      // Do not generate or display any code on selection. Only the explicit Fill action requests one.
    } catch (problem) { error = problem?.message ?? 'This offer expired. Refresh the page to try again.'; }
    finally { fillBusy = false; if (fill) renderFill(error ? { error } : {}); }
  }

  async function confirmFill(automatic = false) {
    if (!fill || fillBusy || stopped) return;
    fillBusy = true;
    const actionFill = fill;
    let failure = '';
    renderFill();
    try {
      if (!automatic) {
        if (!fill.selectedId) throw new Error('Choose an account first.');
        const approval = await send({ type: 'fill.choose', fillId: actionFill.id, accountId: fill.selectedId });
        if (!approval?.ok) throw approval?.error ?? new Error('This offer has expired.');
      }
      const response = await requestCode();
      if (!response?.ok) {
        if (response?.error?.code === 'LOCKED') { showLockedGate(); return; }
        throw response?.error ?? new Error('Could not fill. Please try again.');
      }
      if (!fill || fill.id !== actionFill.id) return;
      const fresh = await waitForStableField(actionFill, automatic);
      if (!fresh) return;
      if (automatic) {
        const confirmation = await send({ type: 'fill.choose', fillId: actionFill.id, accountId: actionFill.selectedId });
        if (!confirmation?.ok) return;
      }
      const result = await safelyFill(fresh, response.data, automatic);
      if (result.stale) { setTimeout(() => { if (fill === actionFill && running) confirmFill(automatic); }, 180); return; }
      if (!result.filled) { renderFill({ error: result.reason }); return; }
      fill.lastCode = response.data;
      setFilledView(response.data.code.length, fresh.kind === 'split');
      send({ type: 'fill.result', filled: !pageOwnedSubmit }).catch(() => {});
      scheduleRefresh();
    } catch (error) {
      if (error?.code === 'EXPIRED' && !automatic) {
        invalidateFill(); overlay.close();
      } else if (!automatic) failure = error?.message ?? 'The connection was interrupted. Nothing was submitted.';
    } finally {
      fillBusy = false;
      if (failure && fill === actionFill && overlay.view === 'fill') renderFill({ error: failure });
    }
  }

  async function performAuto() {
    if (!fill?.auto || fillBusy) return;
    fillBusy = true;
    overlay.close();
    try {
      // Delay only for a freshly focused target; include this in the user-configured delay. No keystroke simulation.
      const delay = 320;
      const source = document.activeElement;
      for (let waited = 0; waited < delay; waited += 40) { await sleep(40); if (!running || !fill?.auto || isTyping) return; }
      if (!target || !target.inputs.every((input) => input.isConnected && isVisible(input))) return;
      if (source && source !== document.activeElement && target.inputs.includes(source) === false) { /* another app focus is acceptable if field remains visible */ }
      if (isActivelyTyping(target.inputs)) return;
      const response = await requestCode();
      if (!response?.ok) { if (response?.error?.code === 'LOCKED') showLockedGate(); return; }
      if (!fill?.auto) return;
      const fresh = await waitForStableField(fill, true);
      if (!fresh) return;
      // Reconfirm trusted status only through the bound background offer, then fill using the native setter + input/change events.
      const result = await safelyFill(fresh, response.data, true, true);
      if (result.stale) { setTimeout(() => { if (fill?.auto && running) { fillBusy = false; performAuto(); } }, 160); return; }
      if (!result.filled) return;
      fill.lastCode = response.data;
      fillApprovedUntil = Date.now() + 180000;
      send({ type: 'fill.result', filled: !pageOwnedSubmit }).catch(() => {});
      scheduleRefresh();
    } catch { /* Reject silently; retry only on a new explicit focus/verification event. */ } finally { fillBusy = false; }
  }

  async function waitForStableField(actionFill, automatic) {
    const t0 = Date.now();
    while (Date.now() - t0 < 1300) {
      if (!running || !fill || fill.id !== actionFill.id) return null;
      const next = findOtpTargets(document, inspectPage(), { includeManualCode: false }) ?? (target?.kind === 'split' ? findSplitWithoutMaxLength(document, inspectPage()) : null);
      if (!next) return null;
      if (next.inputs.every((input, i) => input === actionFill.sourceInputs?.at(i)) || next.inputs.every((input, i) => input === actionFill.initialInputs?.[i])) return next;
      // A framework can replace nodes while rendering the OTP step. Never carry an approval onto a changed DOM without checking it.
      const values = next.inputs.map((input) => input.value ?? '');
      if (values.every((value) => value === '' || /^\d{1,2}$/.test(value)) && next.inputs.every((input) => input !== document.activeElement)) return next;
      await sleep(50);
    }
    return null;
  }

  function fieldsEmpty(inputs) {
    return inputs.every((input) => input.value === '' || input.value === null);
  }

  async function safelyFill(found, codeData, automatic, recheckTrusted = false) {
    if (!fill || !running) return { filled: false, reason: 'The page changed.' };
    if (automatic) {
      if (!fill.auto) return { filled: false, reason: 'Autofill was disabled.' };
      const status = await send({ type: 'fill.detect' });
      if (!status?.ok || status.data.autofill !== 'automatic' || status.data.accounts?.[0]?.id !== codeData.account.id || status.data.accounts[0].site !== fill.site) return { filled: false, reason: 'Trusted autofill is not enabled.' };
    }
    const next = findOtpTargets(document, inspectPage(), { includeManualCode: false }) ?? findSplitWithoutMaxLength(document, inspectPage());
    if (!next || !found.inputs.every((input, i) => input === next.inputs[i]) || next.kind !== found.kind) return { filled: false, stale: true };
    if (!codeData || codeData.account.id !== fill.selectedId || codeData.account.site !== fill.site || !fill.auto && !automatic) {
      if (!(codeData?.account?.id === fill.selectedId && codeData?.account?.site === fill.site)) return { filled: false, reason: 'Account mismatch. Nothing was filled.' };
    }
    if (!/^\d{6}$|^\d{8}$/.test(codeData.code) || codeData.account.digits !== codeData.code.length) return { filled: false, reason: 'The code format does not match this account.' };
    if (!fieldsEmpty(next.inputs)) return { filled: false, reason: 'This field already contains a code you entered. Clear it to fill again.' };
    if (next.kind === 'split' && next.inputs.length !== codeData.code.length && next.inputs.length !== 6 || next.inputs.length === 6 && codeData.code.length === 8) return { filled: false, reason: 'This form has six boxes, but the account needs eight digits.' };
    if (next.kind === 'split' && next.inputs.length !== codeData.code.length) return { filled: false, reason: 'The number of verification boxes does not match the code.' };
    if (automatic && isActivelyTyping(next.inputs)) return { filled: false, reason: 'Typing in progress.' };
    // Check the plaintext input type again directly before writing. Never overwrite a password field.
    if (next.inputs.some((input) => input.type === 'password' || input.disabled || input.readOnly || !isVisible(input))) return { filled: false, reason: 'This field is not editable.' };
    if (!(await permitted())) return { filled: false, reason: 'Website access was removed.' };
    if (next.kind === 'single') {
      const input = next.inputs[0];
      if (input.maxLength > 0 && input.maxLength < codeData.code.length) return { filled: false, reason: 'This field is too short for the code.' };
      writeNative(input, codeData.code);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return input.value === codeData.code ? { filled: true } : { filled: false, reason: 'The website did not accept the filled code.' };
    }
    for (let i = 0; i < next.inputs.length; i++) {
      const input = next.inputs[i];
      if (input.maxLength === 0 || input.maxLength > 1) return { filled: false, reason: 'These boxes no longer accept one digit each.' };
      writeNative(input, codeData.code[i]);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (next.inputs.map((input) => input.value).join('') !== codeData.code) return { filled: false, reason: 'The website did not accept the filled code.' };
    return { filled: true };
  }

  function writeNative(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('The field cannot be filled.');
    setter.call(input, value);
  }

  function scheduleRefresh() {
    clearInterval(codeTimer);
    const actionFill = fill;
    codeTimer = setInterval(async () => {
      if (!running || fill !== actionFill || document.hidden) return;
      if (fillBusy || Date.now() > fillApprovedUntil) return;
      const code = actionFill.lastCode;
      const next = findOtpTargets(document, inspectPage(), { includeManualCode: false }) ?? (actionFill.split ? findSplitWithoutMaxLength(document, inspectPage()) : null);
      if (!next) return;
      if (next.inputs.map((input) => input.value).join('') !== code.code) {
        // User edited, cleared, or moved to another wizard step. Never overwrite.
        clearInterval(codeTimer); codeTimer = null;
        return;
      }
      if (Date.now() < code.expiresAt + 40) return;
      fillBusy = true;
      try {
        const response = await requestCode();
        if (!response?.ok) {
          if (response?.error?.code === 'LOCKED') { clearInterval(codeTimer); codeTimer = null; showLockedGate(); }
          if (response?.error?.code === 'EXPIRED') { clearInterval(codeTimer); codeTimer = null; fillApprovedUntil = 0; overlay.close(); }
          return;
        }
        const fresh = response.data;
        if (!fieldsMatch(next.inputs, actionFill.lastCode.code)) return;
        if (fresh.code === code.code) return;
        // Replace only the exact code TOTPly last wrote; any human-entered value is preserved.
        for (let i = 0; i < next.inputs.length; i++) {
          const input = next.inputs[i];
          if (!isVisible(input) || input.disabled || input.readOnly) return;
          const value = next.kind === 'split' ? fresh.code[i] : fresh.code;
          writeNative(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (next.inputs.map((input) => input.value).join('') === fresh.code) {
          actionFill.lastCode = fresh;
          overlay.onCodeUpdate?.(fresh.code);
        }
      } catch { /* If refresh is interrupted, the old short-lived code will expire. No retry storm. */ } finally { fillBusy = false; }
    }, 600);
  }

  function fieldsMatch(inputs, previousCode) { return inputs.map((input) => input.value).join('') === previousCode; }

  function showLockedGate() {
    invalidateFill();
    overlay.render('locked', { hasVault: true, lockType: settings.lockType, autofill: true });
  }

  async function dismissOverlay(view) {
    clearPill();
    clearInterval(codeTimer); codeTimer = null;
    if (view === 'fill' && fill) { dismissedFill = fill.site; invalidateFill(); }
    if (view === 'setup' && overlay.state?.draft) {
      const { draft } = overlay.state;
      dismissedSetup.add(draft.draftId);
      await send({ type: 'setup.dismiss', draftId: draft.draftId }).catch(() => {});
    }
  }

  function prepareDraftCopy(result) {
    if (result.data.existing) {
      const account = result.data.existing;
      setPill('Account already saved', account.issuer, () => overlay.render('existing', { account }));
    } else if (result.data.draft && !dismissedSetup.has(result.data.draft.draftId) && overlay.view !== 'fill') {
      const draft = result.data.draft;
      setPill('Setup detected', draft.issuer, () => overlay.render('setup', { draft }));
    }
  }

  async function submitCandidate(uri, source) {
    const normalized = validateOtpUri(uri);
    if (!running || seenSecrets.has(normalized)) return;
    seenSecrets.add(normalized);
    const response = await send({ type: 'setup.candidate', uri: normalized, source });
    if (!response?.ok) {
      if (!(await hello())) return;
      const retry = await send({ type: 'setup.candidate', uri: normalized, source });
      if (retry?.ok) prepareDraftCopy(retry);
      return;
    }
    if (response.data.mode === 'locked') { setPill('Vault locked', 'Setup detected', () => overlay.render('locked', { hasVault: true, lockType: settings.lockType, autofill: false })); return; }
    if (response.data.mode === 'off') return;
    prepareDraftCopy(response);
  }

  async function detectManual(context) {
    if (!running || fillBusy || scanBusy || document.hidden || overlay.view === 'fill') return;
    const manual = extractManualSecret(document, context);
    if (!manual || seenSecrets.has(manual.value)) return;
    // Hidden scratch fields are excluded. Only the explicit manual setup input is read and offered on user approval.
    const label = context.title.replace(/\b(?:set\s*up|configure|add|authenticator|app|two[- ]?factor|authentication)\b/gi, ' ').replace(/[|-–·-]+/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 80);
    const uri = `otpauth://totp/${encodeURIComponent(label || location.hostname)}?secret=${manual.value}`;
    await submitCandidate(uri, 'manual');
  }

  async function detectWebQr(context) {
    if (!running || fillBusy || scanBusy || document.hidden || overlay.view === 'fill') return;
    if (overlay.active && ['setup', 'review', 'existing'].includes(overlay.view)) return;
    const images = [...document.images].filter((image) => {
      if (!isVisible(image)) return false;
      const rect = image.getBoundingClientRect();
      return rect.width >= 70 && rect.height >= 70 && rect.width <= 1400 && rect.height <= 1400 && Math.abs(rect.width - rect.height) < Math.max(rect.width, rect.height) * 0.25;
    }).slice(0, 12);
    for (const image of images) {
      if (!running || document.hidden) return;
      const src = image.currentSrc || image.src;
      if (!src || scanned.get(image) === src) continue;
      scanned.set(image, src);
      try {
        const url = new URL(src, location.href);
        if (!['data:', 'blob:', location.protocol].includes(url.protocol) || (url.protocol === 'data:' && !url.href.startsWith('data:image/'))) continue;
        if (url.protocol !== 'data:' && url.hostname !== location.hostname) continue;
        const canvas = document.createElement('canvas');
        const size = 768;
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size);
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, 0, 0, size, size);
        const pixels = ctx.getImageData(0, 0, size, size);
        const raw = decodeQrPixels(pixels.data, size, size);
        if (raw && /^otpauth:\/\//i.test(raw)) {
          if (/^otpauth:\/\/totp\//i.test(raw)) await submitCandidate(raw, 'qr');
          return;
        }
      } catch { /* Cross-origin/canvas tainted or invalid image. No fetch or upload is attempted. */ }
    }
  }

  async function scanImageFile(file, source = 'upload') {
    if (scanBusy || stopped) return { ok: false, error: 'Another QR scan is already in progress.' };
    scanBusy = true;
    try {
      if (!await permitted()) { if (!await hello() || !running) return { ok: false, error: 'Enable website detection in TOTPly to save detected accounts.' }; }
      if (!await permitted()) return { ok: false, error: 'Allow website access in TOTPly to use this feature.' };
      const uri = await localQrFromFile(file);
      scanBusy = false;
      await submitCandidate(uri, source);
      return { ok: true };
    } catch (error) { return { ok: false, error: error?.message ?? 'No authenticator QR code found.' }; } finally { scanBusy = false; }
  }

  function observe() {
    observer?.disconnect();
    observer = new MutationObserver(() => {
      if (!running || document.hidden) return;
      clearTimeout(mutationTimer);
      mutationTimer = setTimeout(() => { scan({ setup: true, fill: true, qr: false }).catch(() => {}); }, 180);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function isActivelyTyping(inputs) {
    if (Date.now() - lastInputAt < 2800) return true;
    return inputs.some((input) => input === document.activeElement && /^\d{1,2}$/.test(input.value ?? '') && input.maxLength !== 1);
  }

  function userActive() {
    if (running) send({ type: 'totply.activity' }).catch(() => {});
  }

  function onDocumentInput(event) {
    if (!event.isTrusted || !running) return;
    if (shouldIgnoreEditable(event.target)) {
      lastInputAt = Date.now(); isTyping = true;
      clearTimeout(focusTimer);
      focusTimer = setTimeout(() => { isTyping = false; }, 2300);
      // Human edit of an auto-filled field revokes automatic replacement.
      if (fill?.auto && target?.inputs.includes(event.target)) clearInterval(codeTimer);
      userActive();
    }
  }

  function onFocus(event) {
    if (!running || !event.isTrusted || !fill?.auto || !target?.inputs.includes(event.target)) return;
    // Only explicit user focus restarts an automatic attempt aborted by typing.
    setTimeout(() => { if (fill?.auto && running && document.activeElement === event.target && fieldsEmpty(target.inputs) && !isActivelyTyping(target.inputs)) performAuto(); }, 140);
  }

  function onVisibility() {
    if (document.hidden) return;
    if (!running && !stopped) { start(); return; }
    userActive();
    scan({ setup: true, fill: true }).catch(() => {});
  }

  function onRouteChange() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    clearPageState();
    clearPill();
    overlay.close();
    dismissedFill = '';
    if (running) setTimeout(() => { if (running) { userActive(); scan({ setup: true, fill: true }).catch(() => {}); } }, 280);
  }

  const listener = (message, sender, sendResponse) => {
    if (sender.id !== ext.runtime.id) return;
    if (message?.type === 'bg.keys') {
      if (!running) return;
      const snap = message.snapshot;
      if (!snap.unlocked) {
        applySnapshot(snap);
        clearInterval(codeTimer); codeTimer = null; fillBusy = false;
        if (overlay.active && ['fill', 'filled'].includes(overlay.view) || fill) {
          invalidateFill();
          overlay.render('locked', { hasVault: true, lockType: settings.lockType, autofill: true });
        }
        return;
      }
      if (snap.generation !== generation) {
        generation = snap.generation;
        clearPageState(); overlay.close();
        applySnapshot(snap);
        scan({ setup: true, fill: true }).catch(() => {});
      } else applySnapshot(snap);
    }
    if (message?.type === 'popup.scan') {
      if (!hasField(location.href)) return;
      scanImageFile(message.file, 'upload').then(sendResponse);
      return true;
    }
    if (message?.type === 'popup.fill') {
      if (!hasField(location.href)) return;
      (async () => {
        if (!running) {
          const ready = await hello();
          if (!ready || !running) { sendResponse({ ok: false, error: 'Unlock TOTPly and enable website detection first.' }); return; }
        }
        if (!await permitted()) { sendResponse({ ok: false, error: 'Enable website detection for this website first.' }); return; }
        const current = findOtpTargets(document, inspectPage(), { includeManualCode: false }) ?? findSplitWithoutMaxLength(document, inspectPage());
        if (!current) { sendResponse({ ok: false, error: 'No verification field was found. Open the verification step and try again.' }); return; }
        // Toolbar fill is explicit user approval, but never bypasses the background offer or overwrite existing input.
        if (!fieldsEmpty(current.inputs)) { sendResponse({ ok: false, error: 'The field already contains a code. Clear it and try again.' }); return; }
        const response = await send({ type: 'fill.detect' });
        if (!response?.ok || !response.data.accounts?.length) { sendResponse({ ok: false, error: 'No saved account matches the current website.' }); return; }
        const fresh = await send({ type: 'fill.detect' });
        fill = { id: fresh?.data?.fillId ?? response.data.fillId, site: currentSite(), auto: false, accounts: fresh?.data?.accounts ?? response.data.accounts, selectedId: message.accountId, split: current.kind === 'split', lastCode: null };
        if (!(await send({ type: 'fill.choose', fillId: fill.id, accountId: message.accountId }))?.ok) { fill = null; sendResponse({ ok: false, error: 'That account is not linked to this website.' }); return; }
        dismissedFill = '';
        await confirmFill(false);
        sendResponse({ ok: overlay.view === 'filled', formSubmitted: pageOwnedSubmit });
        overlay.close();
        fill = null;
      })().catch(() => sendResponse({ ok: false, error: 'Fill could not be completed.' }));
      return true;
    }
  };

  try {
    ext.runtime.onMessage.addListener(listener);
    document.addEventListener('input', onDocumentInput, true);
    document.addEventListener('pointerdown', (event) => { if (event.isTrusted) userActive(); }, { capture: true, passive: true });
    document.addEventListener('keydown', (event) => {
      if (event.isTrusted) userActive();
      if (event.isTrusted && event.key === 'Escape' && overlay.active) { overlay.dismiss(); }
    }, true);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('submit', (event) => {
      if (event.isTrusted && (fill || overlay.view === 'filled' || overlay.view === 'fill')) pageOwnedSubmit = true;
    }, true);
    document.addEventListener('pointerdown', (event) => {
      const button = event.target?.closest?.('button, input[type="submit"], input[type="image"], [role="button"]');
      if (event.isTrusted && button && (fill || overlay.view === 'filled') && /verify|confirm|login|log in|sign in|continue|submit|validate|done|unlock|next|finish|activate/i.test(button.textContent || button.value || button.getAttribute?.('aria-label') || '')) pageOwnedSubmit = true;
    }, { capture: true, passive: true });
    document.addEventListener('keydown', (event) => {
      if (event.isTrusted && event.key === 'Enter' && (fill || overlay.view === 'filled') && event.target?.tagName === 'INPUT') pageOwnedSubmit = true;
    }, true);
    document.addEventListener('visibilitychange', onVisibility);
    globalThis.addEventListener('popstate', onRouteChange);
    globalThis.addEventListener('hashchange', onRouteChange);
    setInterval(onRouteChange, 800); // Also covers history.pushState from SPA login flows without monkeypatching the page.
    start();
  } catch { stopped = true; overlay.destroy(); }
})();
