import styles from './ui.css' with { type: 'text' };

const ICONS = {
  mark: '<svg width="19" height="19" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 3 27.3 9.5v13L16 29 4.7 22.5v-13L16 3Z" stroke="currentColor" stroke-width="2"/><circle cx="16" cy="16" r="4.5" stroke="currentColor" stroke-width="2"/><path d="M16 5v6.5M27 21l-5.8-3M6 21l5.8-3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  close: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 3.5 9 9m0-9-9 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  shield: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.7 13 3.7v3.8c0 3-2.1 5.5-5 6.8-2.9-1.3-5-3.8-5-6.8V3.7L8 1.7Z" stroke="currentColor" stroke-width="1.2"/><path d="m5.7 8 1.6 1.6 3.3-3.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  copy: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.75" y="5.75" width="7.25" height="7.8" rx="1.6" stroke="currentColor" stroke-width="1.25"/><path d="M10 4.3V3.5c0-.9-.7-1.6-1.6-1.6H4.1c-.9 0-1.6.7-1.6 1.6v4.2c0 .9.7 1.6 1.6 1.6h.8" stroke="currentColor" stroke-width="1.25"/></svg>',
};

/** A closed shadow root keeps the page and TOTPly isolated in both DOM and CSS. */
export class TotplyOverlay {
  constructor({ theme = 'system', onDismiss, onTouch, onEnterPin, onAccountSelect, onReview, onOpen, onFill, onPillClick }) {
    this.host = document.createElement('div');
    this.host.id = 'totply-code-card';
    this.host.dataset.theme = theme === 'dark' || theme === 'light' ? theme : 'system';
    this.root = this.host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = styles;
    this.mount = document.createElement('div');
    this.pillWrap = document.createElement('div');
    this.pillWrap.className = 'pill-wrap';
    this.root.append(style, this.mount, this.pillWrap);
    this.callbacks = { onDismiss, onTouch, onEnterPin, onAccountSelect, onReview, onOpen, onFill, onPillClick };
    this.state = null;
    this.pillState = null;
    this.closed = false;
    this.mount.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button || button.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onTouch?.();
      this.action(button, event);
    });
    this.mount.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.dismiss(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') event.stopPropagation();
      if (event.key === 'Tab') {
        const focusable = [...this.mount.querySelectorAll('button:not([disabled]), input, select, textarea')];
        const first = focusable[0]; const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }, true);
    this.mount.addEventListener('input', (event) => { this.callbacks.onTouch?.(); this.onInput?.(event); });
    this.mount.addEventListener('change', (event) => this.onChange?.(event));
    this.mount.addEventListener('submit', (event) => { event.preventDefault(); this.onSubmit?.(); });
  }

  get active() { return !this.closed && this.state !== null; }
  get view() { return this.state?.view ?? null; }

  open() {
    if (!this.host.isConnected) document.documentElement.append(this.host);
  }

  renderPill() {
    if (!this.pillState) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pill';
    button.setAttribute('aria-label', `TOTPly detected: ${this.pillState.text}`);
    const dot = document.createElement('span');
    dot.className = 'pill-dot';
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'pill-text';
    label.textContent = this.pillState.text;
    button.append(dot, label);
    if (this.pillState.hint) {
      const hint = document.createElement('span');
      hint.className = 'pill-hint';
      hint.textContent = this.pillState.hint;
      button.append(hint);
    }
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onTouch?.();
      this.callbacks.onPillClick?.();
    });
    this.pillWrap.replaceChildren(button);
  }

  showPill({ text, hint = '' } = {}) {
    if (this.closed || !text) return;
    this.pillState = { text, hint };
    if (!this.active) { this.renderPill(); this.open(); }
  }

  hidePill() {
    this.pillState = null;
    this.pillWrap.replaceChildren();
    if (!this.active) this.host.remove();
  }

  updateTheme(theme) { this.host.dataset.theme = theme === 'dark' || theme === 'light' ? theme : 'system'; }

  dismiss() {
    if (!this.active) return;
    const view = this.view;
    this.close();
    this.callbacks.onDismiss?.(view);
  }

  close() {
    this.state = null;
    this.onInput = null;
    this.onChange = null;
    this.onSubmit = null;
    this.mount.replaceChildren();
    if (this.pillState) { this.renderPill(); this.open(); } else this.host.remove();
  }

  destroy() { this.closed = true; this.state = null; this.pillState = null; this.host.remove(); }

  // Deliberately uses DOM textContent only: issuer/account names are untrusted text, never markup.
  render(view, options = {}) {
    if (this.closed) return;
    this.state = { view, ...options };
    this.open();
    const top = `<div class="top"><span class="brand">${ICONS.mark} TOTPly</span><button type="button" class="close" data-action="dismiss" aria-label="Dismiss TOTPly">${ICONS.close}</button></div>`;
    let body = '';
    if (view === 'setup') {
      const { draft } = options;
      body = `<p class="eyebrow">Authenticator setup detected</p><h2>Add this account to TOTPly?</h2><p>We recognized an authenticator setup on this page. Nothing is saved yet.</p><div class="identity"><div class="mark" aria-hidden="true">${escapeInitial(draft.issuer)}</div><div><strong>${escapeHtml(draft.issuer)}</strong><small>${escapeHtml(draft.accountName || draft.hostname)}</small></div></div><div class="actions"><button class="btn primary" type="button" data-action="review">Review &amp; save</button><button class="btn" type="button" data-action="dismiss">Not now</button></div><p class="notice">${ICONS.shield} Stored locally only. Never uploaded.</p>`;
    } else if (view === 'existing') {
      const { account } = options;
      body = `<p class="eyebrow">Already in your vault</p><h2>This account is already saved.</h2><div class="identity"><div class="mark" aria-hidden="true">${escapeInitial(account.issuer)}</div><div><strong>${escapeHtml(account.issuer)}</strong><small>${escapeHtml(account.accountName || account.site || 'TOTPly')}</small></div></div><p>No duplicate was added. Open TOTPly to view the code or edit this account.</p><div class="actions"><button class="btn primary" type="button" data-action="dismiss">Done</button></div>`;
    } else if (view === 'locked') {
      body = `<p class="eyebrow">${options.autofill ? 'Verification detected' : 'Authenticator protected'}</p><h2>Unlock TOTPly to use your codes.</h2><p>Enter your ${options.lockType === 'pin' || !options.hasVault ? 'PIN or passcode' : 'master password'} in TOTPly. Your vault stays encrypted here.</p><form><label class="field" for="totply-unlock-code">Vault passcode<input id="totply-unlock-code" type="password" autocomplete="off" required maxlength="256" spellcheck="false" aria-describedby="totply-error"></label><div class="error" id="totply-error" role="alert">${escapeHtml(options.error ?? '')}</div><div class="actions"><button class="btn primary" type="submit">Unlock</button>${options.autofill ? '<button class="btn" type="button" data-action="totply-page">Open TOTPly</button>' : ''}</div></form><p class="notice">${ICONS.shield} Nothing is sent to a server.</p>`;
      this.onInput = (event) => { const error = this.mount.querySelector('#totply-error'); if (error && event.target.id === 'totply-unlock-code') error.textContent = ''; };
      this.onSubmit = () => {
        const input = this.mount.querySelector('#totply-unlock-code');
        if (!input || options.busy) return;
        const passcode = input.value;
        input.value = '';
        this.callbacks.onEnterPin?.(passcode);
      };
    } else if (view === 'fill') {
      const { accounts, selectedId, code, error, busy, newlyFilled } = options;
      const selected = accounts.find((account) => account.id === selectedId) ?? accounts[0];
      const digits = selected?.digits ?? 6;
      const codeBlock = code && selected ? `<div class="note"><p class="eyebrow" style="margin-bottom:3px">${escapeHtml(selected.issuer)} · ${escapeHtml(selected.accountName || selected.site || 'Authenticator')}</p><div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><strong style="font:600 29px/1.3 ui-monospace,Consolas,monospace;letter-spacing:.13em" data-tp-code>${escapeHtml(code)}</strong><button type="button" class="btn" style="flex:0 0 auto;min-height:32px;padding:5px 10px" data-action="copy">${ICONS.copy} Copy</button></div><p class="small" style="margin-top:6px">${newlyFilled ? 'Filled. The code refreshes automatically when its period ends.' : 'The code refreshes automatically when its period ends.'} Check it before confirming.</p></div>` : '';
      const choices = accounts.length > 1 ? `<label class="field" for="totply-fill-account">Use this account<select id="totply-fill-account" style="display:block;width:100%;margin-top:4px;padding:9px 10px;border:1px solid var(--tp-line);border-radius:8px;background:var(--tp-raised);color:var(--tp-ink)">${accounts.map((account) => `<option value="${escapeHtml(account.id)}"${account.id === selected?.id ? ' selected' : ''}>${escapeHtml(account.issuer)} - ${escapeHtml(account.accountName || account.site || 'Authenticator')}</option>`).join('')}</select></label>` : selected ? `<div class="identity"><div class="mark" aria-hidden="true">${escapeInitial(selected.issuer)}</div><div><strong>${escapeHtml(selected.issuer)}</strong><small>${escapeHtml(selected.accountName || selected.site || 'Authenticator')}</small></div></div>` : '';
      const heading = accounts.length > 1 ? 'Which account is this for?' : 'Use your saved authenticator?';
      const action = accounts.length > 1 ? 'Fill selected code' : 'Fill code';
      body = `<p class="eyebrow">Verification field found</p><h2>${heading}</h2>${selected ? `<p>Only fill a code you requested for <strong>${escapeHtml(selected.accountName || selected.issuer)}</strong>. Confirm the account matches this login.</p>` : '<p>Choose the account that belongs to this login.</p>'}${choices}${codeBlock}<div class="error" role="alert" aria-live="polite">${escapeHtml(error ?? '')}</div><div class="actions"><button class="btn primary" type="button" data-action="fill"${!selected || busy ? ' disabled' : ''}>${action}</button></div><p class="notice">${ICONS.shield} Never submits a form or sends a code anywhere.</p>`;
      this.onChange = (event) => { if (event.target.id === 'totply-fill-account') this.callbacks.onAccountSelect?.(event.target.value); };
    } else if (view === 'filled') {
      body = `<p class="eyebrow">Verification code filled</p><h2>Ready when you are.</h2><div class="note"><strong>${options.digits} digits entered${options.split ? ' across the verification boxes' : ''}.</strong><p style="margin-top:4px">Nothing was submitted. Check the code if needed, then finish signing in.</p></div><div class="actions"><button class="btn primary" type="button" data-action="dismiss">Done</button>${options.canFill ? '<button class="btn" type="button" data-action="fill">Fill again</button>' : ''}</div><p class="notice">${ICONS.shield} Expired codes will be replaced if the prompt is still open.</p>`;
    } else if (view === 'empty') {
      body = `<p class="eyebrow">Verification detected</p><h2>No saved account matches this site.</h2><p>Open TOTPly to add an account and link it to this website.</p><div class="actions"><button class="btn primary" type="button" data-action="totply-page">Open TOTPly</button></div>`;
    }
    const wrapper = document.createElement('section');
    wrapper.className = 'card';
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-label', 'TOTPly - your smart authenticator');
    // Parsed instead of innerHTML assignment: same escaped markup, no unsafe-assignment surface.
    const parsed = new DOMParser().parseFromString(`<div aria-live="polite">${top}<div class="body">${body}</div></div>`, 'text/html');
    wrapper.append(parsed.body.firstElementChild);
    this.pillWrap.replaceChildren();
    this.mount.replaceChildren(wrapper);
    if (view === 'fill' && options.code && !options.busy) {
      const node = wrapper.querySelector('[data-tp-code]');
      if (node) this.onCodeUpdate = (nextCode) => {
        if (this.view !== 'fill' || node.isConnected) node.textContent = nextCode;
        const warning = this.mount.querySelector('.notice');
        if (warning) warning.lastChild.textContent = ' Code refreshed. Check this current code before confirming.';
      };
    }
    if (!wrapper.querySelector(':focus')) {
      const primary = wrapper.querySelector('.btn.primary:not([disabled])') ?? wrapper.querySelector('input, select');
      if (primary) {
        try { primary.focus({ preventScroll: true }); } catch { /* Focus can be unavailable for detached automation frames. */ }
      }
    }
  }

  setBusy(busy) {
    for (const button of this.mount.querySelectorAll('button')) button.disabled = busy;
  }

  async action(button) {
    const action = button.dataset.action;
    if (action === 'dismiss') { this.dismiss(); return; }
    if (action === 'review') {
      this.setBusy(true);
      try { await this.callbacks.onReview?.(this.state.draft); } catch { this.setBusy(false); }
      return;
    }
    if (action === 'totply-page') {
      this.setBusy(true);
      try { await this.callbacks.onOpen?.(this.state); } catch { this.setBusy(false); }
      return;
    }
    if (action === 'fill') {
      this.setBusy(true);
      this.callbacks.onFill?.(this.state);
      return;
    }
    if (action === 'copy') {
      const code = this.state.code;
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        const label = button.lastChild;
        if (label) label.textContent = ' Copied';
        button.disabled = true;
        setTimeout(() => { if (button.isConnected) { button.disabled = false; if (label?.isConnected) label.textContent = ' Copy'; } }, 1500);
      } catch { /* Copy is optional. */ }
    }
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function escapeInitial(value) { return escapeHtml(Array.from(String(value ?? '').trim())[0]?.toUpperCase() ?? '•'); }
