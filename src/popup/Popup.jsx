import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { command, secondsLeft } from '../ui/api.js';
import { Icon, Logo } from '../ui/Icon.jsx';
import { AccountArt, accountHint } from '../ui/AccountArt.jsx';
import { TotpField } from '../ui/TotpField.jsx';
import { AccountDialog } from '../ui/AccountDialog.jsx';
import { PasswordInput, PasscodeMeter, useStoredTheme } from '../ui/auth.jsx';

export function PopupApp({ initialReview = null }) {
  const [snap, setSnap] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [phase, setPhase] = useState('loading');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const [dialog, setDialog] = useState(initialReview ? { mode: 'review', draftId: initialReview } : null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [copied, setCopied] = useState('');
  const [page, setPage] = useState(0);
  const [menu, setMenu] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [pinMode, setPinMode] = useState(false);
  const [newPin, setNewPin] = useState(null);
  const [revealedPin, setRevealedPin] = useState(null);
  const [busy, setBusy] = useState(false);
  const { theme, setTheme } = useStoredTheme();
  const searchRef = useRef(null);
  const toastTimer = useRef(null);
  const touchStamp = useRef(0);
  const PAGE_SIZE = 6;

  const refresh = useCallback(async (preserveError = false) => {
    try {
      const next = await command('app.snapshot');
      setSnap(next); if (!preserveError) setError('');
      if (next.pendingPinReveal) {
        const pin = await command('vault.peekPin').catch(() => null);
        if (pin) setRevealedPin(pin);
      }
      document.documentElement.dataset.theme = next.settings?.theme ?? next.prefs?.theme ?? theme;
      return next;
    } catch (problem) { setError(problem.message); return null; }
  }, [theme]);

  useEffect(() => {
    let alive = true;
    refresh().then((next) => { if (alive) { const nextPhase = next?.unlocked ? 'ready' : next?.hasVault ? 'unlock' : 'setup'; setPhase(nextPhase); if (nextPhase === 'unlock') setPinMode(next?.lockType === 'pin'); setNow(Date.now()); } });
    const tick = setInterval(() => {
      setNow(Date.now());
      const stamp = Date.now();
      if (stamp - touchStamp.current > 7000) { touchStamp.current = stamp; command('vault.touch').then((result) => { if (result.locked) refresh(true); }).catch(() => {}); }
    }, 250);
    return () => { alive = false; clearInterval(tick); clearTimeout(toastTimer.current); };
  }, [refresh]);

  useEffect(() => {
    const onMessage = (message) => {
      if (message?.type === 'bg.keys' && message.snapshot) {
        setSnap(message.snapshot);
        if (message.snapshot.unlocked) { setPhase('ready'); setError(''); }
        if (!message.snapshot.unlocked && message.snapshot.hasVault) { setPhase((old) => old === 'ready' || old === 'unlock' ? 'unlock' : old); setPinMode(message.snapshot.lockType === 'pin'); setPasscode(''); }
      }
    };
    browser.runtime.onMessage.addListener(onMessage);
    return () => browser.runtime.onMessage.removeListener(onMessage);
  }, []);

  useEffect(() => {
    if (dialog?.mode === 'review') return;
    document.documentElement.dataset.theme = snap?.settings?.theme ?? snap?.prefs?.theme ?? theme;
  }, [snap, theme]);

  useEffect(() => {
    const previous = document.activeElement;
    return () => { previous?.focus?.(); };
  }, [dialog]);

  useEffect(() => {
    if (phase === 'setup' && newPin === null) setNewPin('');
  }, [phase, newPin]);

  useEffect(() => {
    if (!snap?.unlocked || !initialReview) return;
    command('draft.discard-all').then(() => refresh()).catch(() => {});
    sessionStorage.removeItem('totply.postSetupFill');
  }, []);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === '/' && !dialog && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) { event.preventDefault(); searchRef.current?.focus(); }
      if (event.key === 'Escape' && menu) setMenu(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog, menu]);

  useEffect(() => { setPage(0); }, [query, filter, sort]);

  const accounts = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const list = (snap?.accounts ?? []).filter((account) => (!q || [account.issuer, account.accountName, account.site, account.notes].some((value) => value?.toLocaleLowerCase().includes(q))) && (filter === 'all' || filter === 'favorites' && account.favorite || filter === 'linked' && account.site || filter === 'unlinked' && !account.site));
    return [...list].sort((a, b) => sort === 'az' ? a.issuer.localeCompare(b.issuer) : Number(b.favorite) - Number(a.favorite) || b.createdAt.localeCompare(a.createdAt));
  }, [snap, query, filter, sort]);

  const maxPage = Math.max(0, Math.ceil(accounts.length / PAGE_SIZE) - 1);
  const safePage = Math.min(page, maxPage);
  const visible = accounts.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const drafts = (snap?.pendingDrafts ?? []).filter((draft) => !draft.duplicateOf && now - draft.detectedAt < 600000 && dialog?.mode !== 'review');
  const expiresIn = snap?.expiresAt ? secondsLeft(snap.expiresAt, now) : null;

  function flash(message) {
    setCopied(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setCopied(''), 2400);
  }

  async function copyCode(code, account) {
    try {
      await navigator.clipboard.writeText(code);
      flash(account.id);
      if (account.period) await command('vault.touch').catch(() => {});
    } catch { setError('Clipboard is unavailable. Select the code or enable clipboard access for this page.'); }
  }

  async function login(type, replacement = null) {
    if (busy) return;
    if (!passcode) { setError('Enter your passcode to unlock.'); return; }
    setPhase(type === 'pin' ? 'unlockPin' : 'setupPin');
    setBusy(true); setError('');
    try {
      let ready = await command('vault.create', { passcode, lockType: 'password', settings: { autoLockMs: 300000, theme } });
      if (type === 'pin') ready = await command('vault.changePasscode', { current: passcode, replacement, lockType: 'pin' });
      if (ready.pendingPinReveal) { const pin = await command('vault.peekPin').catch(() => null); if (pin) setRevealedPin(pin); }
      setPasscode('');
      setSnap(await command('app.snapshot'));
      setNewPin(null);
      setPhase('ready'); setNow(Date.now());
    } catch (problem) {
      const restored = await command('app.snapshot').catch(() => null);
      if (restored) setSnap(restored);
      setPhase('setup'); setError(problem.message);
    } finally { setBusy(false); }
  }

  async function unlock() {
    if (busy || !passcode) return;
    setBusy(true); setError('');
    try {
      await command('vault.unlock', { passcode });
      setPasscode(''); setNow(Date.now());
      setSnap(await command('app.snapshot'));
      setPhase('ready');
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  async function lock() {
    setBusy(true); setError('');
    try {
      await command('vault.lock');
      setRevealedPin(null); setPasscode(''); setMenu(false); setDialog(null); setQuery('');
      const next = await command('app.snapshot');
      setSnap(next); setPinMode(next.lockType === 'pin'); setPhase('unlock'); flash('Vault locked');
    } catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }

  async function remove(account) {
    setBusy(true);
    try { await command('account.delete', { id: account.id }); setDeleteTarget(null); await refresh(); flash('Account deleted'); }
    catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }

  async function openOptions(section) {
    const { api } = await import('../ui/api.js');
    await api.tabs.create({ url: api.runtime.getURL(`options.html${section ? `#${section}` : ''}`) });
    window.close();
  }

  async function fillNow(account) {
    try {
      await command('fill.active', { accountId: account.id });
      flash('Code filled on the page. Nothing was submitted.');
      window.close();
    } catch (problem) { setError(problem.message); }
  }

  if (!['ready', 'setup', 'unlock'].includes(phase)) {
    if (!snap) return <main className="popup loading-shell"><div className="spinner" /><p>Opening your local vault…</p></main>;
  }

  return <main className={`popup popup-${phase}`}>
    <header className="popup-header">
      <div className="wordmark"><Logo size={31} /><div><span className="brand-name">TOTPly</span><span className="brand-tagline">Your smart TOTP authenticator.</span></div></div>
      {phase === 'ready' && <div className="header-tools">
        <button className="icon-button" aria-label="Lock vault" title="Lock vault now" onClick={lock} disabled={busy}><Icon name="lock" size={18} /></button>
        <div className="menu-wrap"><button className={`icon-button ${menu ? 'active' : ''}`} aria-label="More actions" aria-expanded={menu} title="Menu" onClick={() => setMenu((open) => !open)}><Icon name="menu" size={18} /></button>
          {menu && <div className="menu" role="menu"><button role="menuitem" onClick={() => { setMenu(false); setNewPin(newPin === null ? '' : null); }}><Icon name="key" size={16} /> Change PIN or password</button><button role="menuitem" onClick={() => openOptions('settings')}><Icon name="gear" size={16} /> Settings</button><button role="menuitem" onClick={() => openOptions('trusted')}><Icon name="shield" size={16} /> Trusted websites</button><button role="menuitem" onClick={() => openOptions('backup')}><Icon name="download" size={16} /> Encrypted backup</button></div>}
        </div>
      </div>}
    </header>

    {phase === 'setup' && <SetupView passcode={passcode} setPasscode={setPasscode} pin={newPin} setPin={setNewPin} busy={busy} error={error} setError={setError} onCreate={login} theme={theme} setTheme={setTheme} />}
    {phase === 'unlock' && <UnlockView snap={snap} passcode={passcode} setPasscode={setPasscode} pinMode={pinMode} setPinMode={(value) => { setPinMode(value); setPasscode(''); setError(''); }} busy={busy} error={error} onUnlock={unlock} revealedPin={revealedPin} title="Welcome back." subtitle="Unlock your vault to view your authenticator codes." />}
    {phase === 'ready' && snap?.unlocked && <>
      {revealedPin && <div className="pin-callout" role="status"><div><span className="eyebrow">Protect your PIN</span><strong>Remember this PIN. It cannot be recovered.</strong><code>{revealedPin}</code></div><button className="icon-button" aria-label="Hide new PIN" onClick={() => setRevealedPin(null)}><Icon name="close" size={15} /></button></div>}
      {newPin !== null && <div className="pin-change"><div className="section-heading"><h2>Change your passcode</h2><button className="icon-button" aria-label="Cancel passcode change" onClick={() => setNewPin(null)}><Icon name="close" size={16} /></button></div><PasscodeChange currentMode={snap.lockType} onDone={async (state) => { if (state?.pendingPinReveal) { const pin = await command('vault.peekPin').catch(() => null); if (pin) setRevealedPin(pin); } setNewPin(null); await refresh(); flash('Passcode changed'); }} onCancel={() => setNewPin(null)} /></div>}
      <div className="popup-tools">
        <label className="search-box"><Icon name="search" size={16} /><input ref={searchRef} placeholder="Search accounts" aria-label="Search accounts" value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>/</kbd>{query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><Icon name="close" size={13} /></button>}</label>
        <div className="list-controls">
          <div className="filters" role="group" aria-label="Filter accounts">{['all', 'favorites', 'linked', 'unlinked'].map((key) => <button key={key} className={filter === key ? 'active' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>{key === 'all' ? 'All' : key === 'favorites' ? 'Favorites' : key === 'linked' ? 'Autofill' : 'Other'}{key === 'all' && <span className="count">{snap.accounts.length}</span>}</button>)}</div>
          <label className="sort-select"><span className="sr-only">Sort accounts</span><select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort accounts"><option value="recent">Recently added</option><option value="az">A–Z</option></select><Icon name="down" size={12} /></label>
        </div>
      </div>

      {drafts.length > 0 && <section className="pending-offers" aria-label="Authenticator setups waiting for review">{drafts.map((draft) => <div className="offer" key={draft.draftId}><span className="offer-icon"><Icon name="shield" size={19} /></span><div className="offer-copy"><span className="eyebrow">Setup detected</span><strong>{draft.issuer}</strong><span>{draft.accountName || draft.hostname} · Not saved yet</span></div><button className="button primary small-button" onClick={() => setDialog({ mode: 'review', draftId: draft.draftId })}>Review</button></div>)}</section>}

      <section className="vault-body" aria-label="Authenticator accounts">
        {snap.accounts.length === 0 ? <EmptyVault onAdd={() => setDialog({ mode: 'add' })} onSetup={() => openOptions('settings')} /> : visible.length === 0 ? <div className="empty-state"><span className="empty-art"><Icon name="search" size={26} /></span><h3>No accounts found</h3><p>Try a different search or filter.</p><button className="button" onClick={() => { setQuery(''); setFilter('all'); }}>Clear filters</button></div> : <div className="account-list">{visible.map((account) => <article className={`account-card ${account.favorite ? 'is-favorite' : ''}`} key={account.id}>
          <div className="account-top"><AccountArt account={account} /><div className="account-info"><h3 title={account.issuer}>{account.issuer}</h3><p title={accountHint(account)}>{accountHint(account)}</p></div><button className={`icon-button favorite ${account.favorite ? 'active' : ''}`} aria-label={`${account.favorite ? 'Remove' : 'Add'} ${account.issuer} ${account.favorite ? 'from' : 'to'} favorites`} aria-pressed={account.favorite} title={account.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={async () => { await command('account.favorite', { id: account.id }).catch((problem) => setError(problem.message)); await refresh(); }}><Icon name="star" filled={account.favorite} size={15} /></button></div>
          <TotpField account={account} now={now} urgentLock={() => refresh()} copied={copied === account.id} onCopy={(code) => copyCode(code, account)} />
          <div className="account-footer"><span className={`site-label ${account.site ? '' : 'unlinked'}`}><Icon name={account.site ? 'globe' : 'info'} size={12} />{account.site || 'Not linked to a website'}</span><div className="account-actions">{account.site && <button className="text-button fill-link" onClick={() => fillNow(account)} disabled={busy} title="Fill the open verification field on the current website. Requires website detection.">Fill now</button>}<button className="icon-button small" aria-label={`Edit ${account.issuer}`} title="Edit account" onClick={() => setDialog({ mode: 'edit', account })}><Icon name="edit" size={14} /></button><button className="icon-button small danger-hover" aria-label={`Delete ${account.issuer}`} title="Delete account" onClick={() => setDeleteTarget(account)}><Icon name="trash" size={14} /></button></div></div>
        </article>)}</div>}
        {accounts.length > PAGE_SIZE && <div className="pagination"><button className="icon-button" aria-label="Previous account page" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}><Icon name="back" size={15} /></button><span>Page {safePage + 1} of {maxPage + 1}</span><button className="icon-button" aria-label="Next account page" disabled={safePage >= maxPage} onClick={() => setPage(safePage + 1)}><Icon name="chevron" size={15} /></button></div>}
      </section>

      <footer className="popup-footer"><button className="add-account-button" onClick={() => setDialog({ mode: 'add' })}><span className="add-icon"><Icon name="plus" size={19} /></span><span><strong>Add authenticator</strong><small>Enter a key manually or upload a QR screenshot</small></span><Icon name="chevron" size={16} /></button><div className="footer-meta"><span title="Codes are derived on this device using the RFC 6238 TOTP standard."><Icon name="shield" size={12} /> Local &amp; encrypted <i />{expiresIn !== null ? `Locks in ${formatLock(expiresIn)}` : 'Locked'}</span><button onClick={() => openOptions('settings')}><Icon name="gear" size={13} /> Settings</button></div></footer>
    </>}

    {(copied && copied.length > 10) && <div className="toast" role="status"><Icon name="checkCircle" size={16} />{copied}</div>}
    {error && phase === 'ready' && <div className="inline-alert" role="alert"><Icon name="alert" size={16} /><span>{error}</span><button aria-label="Dismiss error" className="icon-button" onClick={() => setError('')}><Icon name="close" size={13} /></button></div>}
    {dialog && <AccountDialog key={`${dialog.mode}-${dialog.account?.id ?? dialog.draftId ?? 'new'}`} mode={dialog.mode} account={dialog.account} draftId={dialog.draftId} onClose={() => setDialog(null)} onSaved={async (result) => { if (dialog.mode === 'review' && snap.accounts.length === 0) { sessionStorage.setItem('totply.postSetupFill', '1'); } const next = await refresh(); flash(dialog.mode === 'add' ? 'Authenticator added' : dialog.mode === 'edit' ? 'Changes saved' : 'Account saved'); if (dialog.mode === 'review' && next?.unlocked && next.accounts.length === 1) setRevealedPin(null); }} />}
    {deleteTarget && <ConfirmDelete account={deleteTarget} busy={busy} onCancel={() => setDeleteTarget(null)} onConfirm={() => remove(deleteTarget)} />}
  </main>;
}

function formatLock(seconds) { return seconds >= 86400 ? `${Math.floor(seconds / 86400)}d` : seconds >= 3600 ? `${Math.floor(seconds / 3600)}h` : seconds >= 60 ? `${Math.floor(seconds / 60)}m` : `${seconds}s`; }

export function SetupView({ passcode, setPasscode, pin, setPin, busy, error, setError, onCreate, theme, setTheme }) {
  // PIN first-time setup is deliberately a two-step flow: create a master password to protect a trusted PIN, then switch to PIN.
  const [mode, setMode] = useState('password');
  const [confirmation, setConfirmation] = useState('');
  const [strength, setStrength] = useState({ score: 0, label: '' });
  return <div className="onboarding">
    <section className="onboarding-intro"><span className="intro-badge"><Icon name="shield" size={15} /></span><p className="eyebrow">Private by architecture</p><h1>One quiet place<br />for your <em>second factor.</em></h1><p className="intro-copy">Codes, keys and account details are encrypted in this browser. No account, no cloud, no telemetry.</p></section>
    <form className="auth-form" onSubmit={(event) => { event.preventDefault(); if (passcode !== confirmation) { setError('Passwords do not match.'); return; } if (mode === 'pin' && !/^\d{6,12}$/.test(pin)) { setError('Use a PIN with 6 to 12 digits.'); return; } onCreate(mode, mode === 'pin' ? pin : null); }} noValidate>
      <div className="auth-eyebrow"><span className="mini-rule" /> Create your vault</div>
      {error && <div className="form-alert" role="alert"><Icon name="alert" size={15} />{error}</div>}
      <PasswordInput id="new-vault-password" label={mode === 'pin' ? 'Create a master password first (for recovery-grade protection)' : 'Master password'} value={passcode} onChange={setPasscode} onStrength={setStrength} placeholder="At least 12 characters" autoComplete="new-password" autoFocus hint={<p className="field-help">Use a unique passphrase. TOTPly never receives it, so it cannot reset it for you.</p>} />
      {mode === 'password' && <PasswordInput id="confirm-vault-password" label="Confirm master password" value={confirmation} onChange={setConfirmation} placeholder="Enter it once more" autoComplete="new-password" />}
      <PasscodeMeter strength={strength} passcode={passcode} />
      {mode === 'pin' && <div className="form-note"><Icon name="info" size={15} /><span>A 6–12 digit PIN is convenient, but low entropy. Choose it only if this browser profile itself is protected. Use a master password for stronger protection.</span></div>}
      {mode === 'pin' && <PasswordInput id="new-vault-pin" label="Choose a PIN (6–12 digits)" value={pin} onChange={(value) => setPin(value.replace(/\D/g, '').slice(0, 12))} placeholder="Six or more digits" autoComplete="new-password" inputMode="numeric" />}
      <button className="button primary wide-button" type="submit" disabled={busy || mode === 'pin' && !/^\d{6,12}$/.test(pin)}>{busy ? 'Deriving your vault key…' : mode === 'pin' ? 'Use this PIN to unlock' : 'Create encrypted vault'} <Icon name="chevron" size={16} /></button>
      <div className="alt-choice"><span>{mode === 'pin' ? 'Changed your mind?' : 'Prefer a PIN instead?'}</span><button type="button" className="text-button" onClick={() => { setMode(mode === 'pin' ? 'password' : 'pin'); setPasscode(''); setConfirmation(''); setPin(''); setError(''); }}>{mode === 'pin' ? 'Use a master password' : 'Set up a PIN'}</button></div>
      <p className="auth-footnote"><Icon name="lock" size={11} /> PBKDF2-SHA-256 · AES-256-GCM · Local only</p>
      <button type="button" className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} />{theme === 'dark' ? 'Use light theme' : 'Use dark theme'}</button>
    </form>
  </div>;
}

export function UnlockView({ snap, passcode, setPasscode, pinMode, setPinMode, busy, error, onUnlock, revealedPin, title, subtitle }) {
  return <div className="unlock-view"><div className="unlock-art"><span className="lock-halo"><Icon name="lock" size={23} /></span></div><div className="unlock-heading"><p className="eyebrow">Your vault is locked</p><h1>{title}</h1><p>{subtitle}</p></div>
    {revealedPin && <div className="pin-callout" role="status"><div><span className="eyebrow">Remember your new PIN</span><code>{revealedPin}</code></div></div>}
    <form onSubmit={(event) => { event.preventDefault(); onUnlock(); }} className="auth-form">
      {error && <div className="form-alert" role="alert"><Icon name="alert" size={15} /><span>{error}</span></div>}
      {pinMode ? <label className="form-field"><span className="sr-only">PIN</span><input autoFocus id="vault-passcode" aria-label="PIN or master password" className="pin-input" type="password" inputMode="numeric" autoComplete="off" maxLength={12} placeholder="Enter your PIN" value={passcode} onChange={(event) => setPasscode(event.target.value.replace(/\D/g, ''))} /></label> : <PasswordInput id="vault-passcode" label="Master password" aria-label="PIN or master password" value={passcode} onChange={setPasscode} placeholder="Enter your master password" autoComplete="current-password" />}
      <button className="button primary wide-button" type="submit" disabled={busy || !passcode}>{busy ? 'Unlocking…' : 'Unlock vault'} <Icon name="chevron" size={16} /></button>
      <button className="text-button switch-mode" type="button" onClick={() => setPinMode(!pinMode)}>{pinMode ? 'Use master password instead' : 'Use PIN instead'}</button>
    </form><p className="unlock-footnote"><Icon name="shield" size={12} /> Only the right passcode decrypts your accounts.</p></div>;
}

function PasscodeChange({ currentMode, onDone, onCancel }) {
  const [current, setCurrent] = useState('');
  const [replacement, setReplacement] = useState('');
  const [confirm, setConfirmValue] = useState('');
  const [strength, setStrength] = useState({ score: 0, label: '' });
  const [mode, setMode] = useState(currentMode === 'pin' ? 'pin' : 'password');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (replacement !== confirm) { setError('The new passcodes do not match.'); return; }
    setBusy(true); setError('');
    try { const state = await command('vault.changePasscode', { current, replacement, lockType: mode }); await onDone(state); }
    catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }
  return <form className="auth-form pin-change-form" onSubmit={submit}>
    {error && <div className="form-alert" role="alert"><Icon name="alert" size={15} /><span>{error}</span></div>}
    <PasswordInput id="current-passcode" label="Current passcode" value={current} onChange={setCurrent} autoComplete="current-password" />
    <label className="form-field"><span>New passcode type</span><select value={mode} onChange={(event) => { setMode(event.target.value); setReplacement(''); setConfirmValue(''); }}><option value="password">Master password (recommended)</option><option value="pin">Numeric PIN (6–12 digits)</option></select></label>
    <PasswordInput id="replacement-passcode" label={mode === 'pin' ? 'New PIN (6–12 digits)' : 'New master password'} value={replacement} onChange={mode === 'pin' ? (value) => setReplacement(value.replace(/\D/g, '').slice(0, 12)) : setReplacement} onStrength={setStrength} autoComplete="new-password" />
    <PasswordInput id="confirm-new-passcode" label="Confirm new passcode" value={confirm} onChange={setConfirmValue} autoComplete="new-password" />
    {mode === 'password' && <PasscodeMeter strength={strength} passcode={replacement} />}
    <p className="field-help">This creates a fresh vault key and invalidates the old session. It does not change your existing encrypted backups; keep their separate password.</p>
    <div className="dialog-actions"><button type="button" className="button" onClick={onCancel} disabled={busy}>Cancel</button><button type="submit" className="button primary" disabled={busy || !current || (mode === 'pin' ? !/^\d{6,12}$/.test(replacement) : replacement.length < 12) || !confirm}>{busy ? 'Re-encrypting…' : 'Change passcode'}</button></div>
  </form>;
}

function EmptyVault({ onAdd, onSetup }) {
  return <div className="empty-state"><span className="empty-art"><Logo size={42} /></span><p className="eyebrow">A clear slate</p><h3>Your authenticator, ready when you are.</h3><p>Add your first account using its setup key. After that, TOTPly can recognize your verification fields and fill codes for you.</p><button className="button primary" onClick={onAdd}><Icon name="plus" size={16} /> Add your first account</button><button className="text-button more-link" onClick={onSetup}>Enable setup detection &amp; autofill <Icon name="chevron" size={12} /></button></div>;
}

function ConfirmDelete({ account, busy, onCancel, onConfirm }) {
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}><section className="dialog confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-account-title" onKeyDown={(event) => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onCancel(); } }}>
    <div className="dialog-heading"><div><p className="eyebrow">Remove from this vault</p><h2 id="delete-account-title">Delete {account.issuer}?</h2></div><button type="button" className="icon-button" aria-label="Cancel delete" disabled={busy} onClick={onCancel}><Icon name="close" /></button></div>
    <p className="confirm-copy">This removes <strong>{account.accountName || 'the authenticator account'}</strong> from your local vault. Your setup key will no longer be available here. If this is your only authenticator, make sure you have another way to sign in before continuing.</p>
    <div className="dialog-actions"><button type="button" className="button" onClick={onCancel} disabled={busy}>Keep account</button><button type="button" className="button danger" onClick={onConfirm} disabled={busy}>{busy ? 'Deleting…' : 'Delete account'}</button></div>
  </section></div>;
}
