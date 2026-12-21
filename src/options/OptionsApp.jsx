import { useCallback, useEffect, useRef, useState } from 'react';
import { api, command, createDownload } from '../ui/api.js';
import { Icon, Logo } from '../ui/Icon.jsx';
import { AccountArt, accountHint } from '../ui/AccountArt.jsx';
import { AccountDialog } from '../ui/AccountDialog.jsx';
import { PasswordInput, PasscodeMeter, applyTheme, resolveTheme, useStoredTheme } from '../ui/auth.jsx';
import { readErrorLogText } from '../shared/log.js';
import { readFileAsDataUrl, readTextFile } from '../ui/files.js';
import { ALL_SITES_ORIGINS } from '../shared/protocol.js';

const LOCK_TIMES = [[30000, '30 seconds'], [60000, '1 minute'], [300000, '5 minutes'], [900000, '15 minutes'], [1800000, '30 minutes'], [3600000, '1 hour'], [14400000, '4 hours'], [43200000, '12 hours'], [86400000, '1 day'], [259200000, '3 days'], [604800000, '7 days']];
const FILL_DELAYS = [[0, 'Instantly'], [400, 'After 0.4 seconds'], [700, 'After 0.7 seconds'], [1000, 'After 1 second']];
const tabDefs = [['overview', 'Overview', 'shield'], ['security', 'Security', 'lock'], ['autofill', 'Detection & autofill', 'globe'], ['trusted', 'Trusted websites', 'key'], ['backup', 'Encrypted backup', 'download'], ['appearance', 'Appearance & alerts', 'sun']];
const DEFAULT_FORM = { lockMode: 'password', autoLockMs: 300000, theme: 'system', detection: false, autofill: 'ask', notifications: true, fillDelayMs: 700 };

export function OptionsApp() {
  const [snap, setSnap] = useState(null);
  const [tab, setTab] = useState(() => { const value = location.hash.slice(1); return tabDefs.some(([id]) => id === value) ? value : 'overview'; });
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [passcode, setPasscode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pin, setPin] = useState('');
  const [strength, setStrength] = useState({ score: 0, label: '' });
  const [mode, setMode] = useState('password');
  const [busy, setBusy] = useState(false);
  const [trustedInput, setTrustedInput] = useState('');
  const [revealedPin, setRevealedPin] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [logText, setLogText] = useState('');
  const toastTimer = useRef(null);
  const savedTheme = useStoredTheme();
  const form = snap?.settings ? { ...DEFAULT_FORM, ...snap.settings } : null;

  const refreshLog = useCallback(async () => { setLogText(await readErrorLogText()); }, []);
  const refresh = useCallback(async () => {
    const next = await command('app.snapshot');
    setSnap(next); setNow(Date.now());
    applyTheme(next.settings?.theme ?? next.prefs?.theme ?? savedTheme.theme);
    void refreshLog();
    return next;
  }, [savedTheme.theme, refreshLog]);

  useEffect(() => {
    refresh().catch((problem) => { setError(problem.message); void refreshLog(); });
    const tick = setInterval(() => {
      setNow(Date.now());
      if (!document.hidden) command('vault.touch').then((result) => { if (result.locked) refresh().catch(() => {}); }).catch(() => {});
    }, 5000);
    return () => { clearInterval(tick); clearTimeout(toastTimer.current); };
  }, [refresh, refreshLog]);

  useEffect(() => {
    const onMessage = (message) => {
      if (message?.type === 'bg.keys' && message.snapshot) { setSnap(message.snapshot); if (message.snapshot.unlocked) setError(''); }
    };
    const onHash = () => { const next = location.hash.slice(1); if (tabDefs.some(([id]) => id === next)) setTab(next); };
    browser.runtime.onMessage.addListener(onMessage);
    window.addEventListener('hashchange', onHash);
    return () => { browser.runtime.onMessage.removeListener(onMessage); window.removeEventListener('hashchange', onHash); };
  }, []);

  useEffect(() => {
    const onKey = (event) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'l') { event.preventDefault(); lock(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const flash = (message) => { setNotice(message); setError(''); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setNotice(''), 3500); };
  const fail = (problem) => { setNotice(''); setError(problem.message ?? 'Something went wrong.'); void refreshLog(); };

  async function unlock() {
    if (busy || !passcode) return;
    setBusy(true); setError('');
    try {
      const state = await command('vault.unlock', { passcode });
      setPasscode(''); await refresh(); flash('Vault unlocked');
      if (state.pendingPinReveal) setRevealedPin(await command('vault.peekPin').catch(() => null));
    } catch (problem) { fail(problem); } finally { setBusy(false); }
  }

  async function createVault(type) {
    if (busy) return;
    if (passcode !== confirm) { setError('Passwords do not match.'); return; }
    if (type === 'pin' && !/^\d{6,12}$/.test(pin)) { setError('Use a PIN with 6 to 12 digits.'); return; }
    setBusy(true); setError('');
    try {
      await command('vault.create', { passcode, lockType: 'password', settings: { autoLockMs: 300000, theme: savedTheme.theme } });
      if (type === 'pin') {
        const state = await command('vault.changePasscode', { current: passcode, replacement: pin, lockType: 'pin' });
        if (state.pendingPinReveal) setRevealedPin(await command('vault.peekPin').catch(() => null));
      }
      setPasscode(''); setConfirm(''); setPin(''); await refresh(); flash('Encrypted vault created');
    } catch (problem) { fail(problem); await refresh().catch(() => {}); } finally { setBusy(false); }
  }

  async function lock() {
    try { await command('vault.lock'); setRevealedPin(null); setPasscode(''); await refresh(); setNow(Date.now()); flash('Vault locked'); } catch (problem) { fail(problem); }
  }

  async function saveSettings(patch, toast = 'Settings saved') {
    if (busy) return;
    setBusy(true);
    try {
      const next = await command('settings.update', { settings: { ...form, ...patch } });
      setSnap((old) => ({ ...old, settings: next }));
      flash(toast);
    } catch (problem) { fail(problem); } finally { setBusy(false); }
  }

  async function toggleDetection(enabled) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (enabled) {
        const granted = await api.permissions.request({ origins: [...ALL_SITES_ORIGINS] });
        if (!granted) { setError('Website access was not granted. Detection remains off.'); return; }
        const next = await command('settings.update', { settings: { ...form, detection: true, autofill: form.autofill === 'off' ? 'ask' : form.autofill } });
        setSnap((old) => ({ ...old, settings: next }));
        flash('Setup detection and verification matching are now on');
      } else {
        const prev = await command('app.snapshot');
        const next = await command('settings.update', { settings: { ...prev.settings, detection: false, autofill: 'off' } });
        setSnap((old) => ({ ...old, settings: next }));
        // Relinquish the optional broad permission; the user can re-enable it at any time.
        await api.permissions.remove({ origins: [...ALL_SITES_ORIGINS] }).catch(() => {});
        flash('Website access removed. Detection and autofill are off.');
      }
    } catch (problem) { fail(problem); } finally { setBusy(false); await refresh().catch(() => {}); }
  }

  async function addTrusted(event) {
    event.preventDefault();
    if (!trustedInput.trim() || busy) return;
    setBusy(true);
    try {
      const sites = await command('trusted.add', { site: trustedInput.trim().toLowerCase() });
      setSnap((old) => ({ ...old, trustedSites: sites })); setTrustedInput(''); flash('Website added to trusted autofill');
    } catch (problem) { fail(problem); } finally { setBusy(false); }
  }

  async function removeTrusted(site) {
    try { const sites = await command('trusted.remove', { site }); setSnap((old) => ({ ...old, trustedSites: sites })); flash('Website removed from trusted autofill'); } catch (problem) { fail(problem); }
  }

  if (!snap) return <main className="options-loading"><span className="spinner" /><Logo size={38} /><h1>TOTPly</h1><p>{error || 'Opening your encrypted vault…'}</p></main>;

  const unlocked = snap.unlocked;
  const title = tabDefs.find(([id]) => id === tab)?.[1] ?? 'Overview';
  const live = unlocked && snap.expiresAt > now;
  return <div className="options-shell">
    <aside className={`options-sidebar ${mobileNav ? 'mobile-open' : ''}`}>
      <button className="sidebar-brand" onClick={() => navigate('overview')} aria-label="TOTPly overview"><Logo size={35} /><span>TOTPly</span></button>
      <p className="nav-label">Your vault</p>
      <nav aria-label="Settings sections">{tabDefs.map(([id, label, icon]) => <button key={id} className={`nav-item ${tab === id ? 'active' : ''}`} onClick={() => navigate(id)} aria-current={tab === id ? 'page' : undefined}><Icon name={icon} size={18} /><span>{label}</span>{id === 'trusted' && unlocked && snap.trustedSites.length > 0 && <small>{snap.trustedSites.length}</small>}</button>)}</nav>
      <div className="sidebar-bottom">
        <div className="privacy-card"><span className="privacy-card-icon"><Icon name="shield" size={19} /></span><h3>Yours. And only yours.</h3><p>Keys are encrypted before they touch storage. No cloud, no tracking, no outgoing code requests.</p><a href="https://nexoratechsolutions.github.io/totply/privacy.html" target="_blank" rel="noreferrer">Privacy policy <Icon name="chevron" size={12} /></a></div>
        {logText && <button className="text-button log-download" onClick={() => createDownload('totply-logs.txt', logText, 'text/plain')}><Icon name="download" size={13} /> Download logs.txt</button>}
        <div className="sidebar-build"><span className="status-dot" /> Local vault <span>v{snap.version}</span></div>
      </div>
    </aside>
    {mobileNav && <button className="nav-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <div className="options-main">
      <header className="options-topbar"><button className="icon-button mobile-menu" aria-label="Toggle navigation" onClick={() => setMobileNav(!mobileNav)}><Icon name="menu" size={20} /></button><span className="topbar-path">Settings <i>/</i> <strong>{title}</strong></span><div className="topbar-right"><span className={`vault-badge ${live ? 'unlocked' : 'locked'}`}><span className="status-dot" />{live ? `Unlocked · auto-locks in ${formatRemaining(snap.expiresAt - now)}` : unlocked ? 'Locking…' : 'Vault locked'}</span>{unlocked && <button className="button small-button" onClick={lock}><Icon name="lock" size={13} /> Lock now</button>}</div></header>
      {notice && <div className="options-toast" role="status"><Icon name="checkCircle" size={17} /><span>{notice}</span><button className="icon-button" onClick={() => setNotice('')} aria-label="Dismiss notice"><Icon name="close" size={13} /></button></div>}
      {!unlocked ? <div className="options-gate"><div className="gate-card">
        {revealedPin && <div className="gate-pin"><span className="eyebrow">Remember this PIN</span><p>It cannot be recovered. TOTPly only stores an encrypted vault.</p><code>{revealedPin}</code><button className="text-button" onClick={() => setRevealedPin(null)}>I have saved it, hide PIN</button></div>}
        {snap.hasVault ? <><span className="gate-icon"><Icon name="lock" size={24} /></span><h1>Unlock to manage your vault.</h1><p>Codes, website links, trusted domains and encrypted backups all require your passcode.</p><form onSubmit={(event) => { event.preventDefault(); unlock(); }} className="gate-form">{error && <div className="form-alert" role="alert"><Icon name="alert" size={15} /><span>{error}</span></div>}<PasswordInput id="options-passcode" label={snap.lockType === 'pin' ? 'PIN or master password' : 'Master password'} aria-label="PIN or master password" value={passcode} onChange={setPasscode} autoFocus placeholder="Enter your passcode" autoComplete="current-password" /><button className="button primary wide-button" disabled={busy || !passcode}>{busy ? 'Verifying…' : 'Unlock vault'} <Icon name="chevron" size={16} /></button>{snap.lockType === 'pin' && <p className="gate-small">Forgot your PIN? Use your master password, or restore an encrypted backup.</p>}</form></> : <FirstRun passcode={passcode} setPasscode={setPasscode} confirm={confirm} setConfirm={setConfirm} pin={pin} setPin={setPin} mode={mode} setMode={setMode} strength={strength} setStrength={setStrength} busy={busy} error={error} setError={setError} onSave={createVault} theme={savedTheme.theme} onTheme={savedTheme.setTheme} />}
      </div></div> : <div className="options-content">
        <div className="page-heading"><p className="eyebrow">Your private authenticator</p><h1>{title}</h1><p>{pageIntro(tab)}</p></div>
        {error && <div className="form-alert page-error" role="alert"><Icon name="alert" size={16} /><span>{error}</span><button className="icon-button" onClick={() => setError('')} aria-label="Dismiss error"><Icon name="close" size={13} /></button></div>}
        {tab === 'overview' && <Overview snap={snap} onAdd={() => setDialog({ mode: 'add' })} onReview={(draftId) => setDialog({ mode: 'review', draftId })} onEdit={(account) => setDialog({ mode: 'edit', account })} onDelete={async (account) => { try { await command('account.delete', { id: account.id }); await refresh(); flash('Account deleted'); } catch (problem) { fail(problem); } }} onNavigate={navigate} onFill={async (account) => { try { await command('fill.active', { accountId: account.id }); flash('Code filled. Nothing was submitted.'); } catch (problem) { fail(problem); } }} onDismiss={async (draft) => { try { await command('account.save', { draftId: draft.draftId, site: draft.site, account: { issuer: draft.issuer, accountName: draft.accountName || '', algorithm: 'SHA1', digits: 6, period: 30 } }); await refresh(); flash('Account saved'); } catch (problem) { fail(problem); } }} />}
        {tab === 'security' && <SecuritySettings snap={snap} form={form} busy={busy} save={saveSettings} refresh={refresh} reveal={setRevealedPin} flash={flash} fail={fail} />}
        {tab === 'autofill' && <AutofillSettings snap={snap} form={form} busy={busy} save={saveSettings} toggleDetection={toggleDetection} refresh={refresh} />}
        {tab === 'trusted' && <TrustedSettings snap={snap} form={form} busy={busy} value={trustedInput} setValue={setTrustedInput} add={addTrusted} remove={removeTrusted} openAutofill={() => navigate('autofill')} save={saveSettings} />}
        {tab === 'backup' && <BackupSettings snap={snap} refresh={refresh} flash={flash} fail={fail} />}
        {tab === 'appearance' && <AppearanceSettings form={form} busy={busy} save={saveSettings} themeHook={savedTheme} />}
        <footer className="options-footer"><span><Icon name="shield" size={12} /> TOTPly {snap.version} <i>·</i> Built for Chrome &amp; Firefox</span><a href="https://nexoratechsolutions.github.io/totply/privacy.html" target="_blank" rel="noreferrer">Privacy</a><span className="footer-key">Lock shortcut <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd></span></footer>
      </div>}
    </div>
    {dialog && <AccountDialog key={`${dialog.mode}-${dialog.account?.id ?? dialog.draftId ?? 'new'}`} mode={dialog.mode} account={dialog.account} draftId={dialog.draftId} onClose={() => setDialog(null)} onSaved={async () => { await refresh(); flash('Saved to your encrypted vault'); }} />}
  </div>;

  function navigate(id) { setTab(id); setMobileNav(false); history.replaceState(null, '', `#${id}`); window.scrollTo({ top: 0, behavior: 'smooth' }); }
}

function pageIntro(tab) {
  return { overview: 'Every account, secured on this device. Check your vault at a glance and make changes whenever you need.', security: 'Choose what protects your vault and how long it stays unlocked while you are away.', autofill: 'Decide when TOTPly recognizes authenticators and how it fills your codes. You remain in control.', trusted: 'Trusted sites can receive a matching code automatically while TOTPly is unlocked. Never whitelist a site you do not recognize.', backup: 'Keep a portable copy of your accounts. Backups are always encrypted with their own password.', appearance: 'Set the look of TOTPly and choose which confirmations you want to see.' }[tab];
}

function formatRemaining(ms) {
  if (ms <= 0) return 'now';
  const s = Math.ceil(ms / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

function Toggle({ checked, onChange, label, description, disabled = false }) {
  return <label className={`toggle-row ${disabled ? 'disabled' : ''}`}><span className="toggle-copy"><strong>{label}</strong>{description && <span>{description}</span>}</span><input className="sr-only" type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} /><span className="toggle-track" aria-hidden="true"><span /></span></label>;
}

function FirstRun({ passcode, setPasscode, confirm, setConfirm, pin, setPin, mode, setMode, strength, setStrength, busy, error, setError, onSave, theme, onTheme }) {
  return <div className="first-run"><span className="gate-icon"><Logo size={45} /></span><p className="eyebrow">Welcome to TOTPly</p><h1>Your keys. Your browser.<br /><em>Nobody else’s business.</em></h1><p className="first-run-copy">Create the master password that encrypts and unlocks your vault. It is never stored or sent anywhere, so only you can open your accounts.</p>
    <form className="gate-form" onSubmit={(event) => { event.preventDefault(); onSave(mode); if (mode === 'password' && passcode === confirm && passcode.length >= 12) { /* vault creation happens here */ } }} noValidate>
      {error && <div className="form-alert" role="alert"><Icon name="alert" size={15} /><span>{error}</span></div>}
      <PasswordInput id="options-new-passcode" label={mode === 'pin' ? 'First, create a master password' : 'Master password'} value={passcode} onChange={(value) => { setPasscode(value); setStrength(estimate(value)); }} autoFocus onStrength={setStrength} placeholder="At least 12 characters" autoComplete="new-password" hint={<span className="field-help">A long, unique passphrase gives your vault stronger protection.</span>} />
      <PasswordInput id="options-confirm-passcode" label="Confirm master password" value={confirm} onChange={setConfirm} placeholder="Enter it again" autoComplete="new-password" />
      {mode === 'password' && <PasscodeMeter strength={strength} passcode={passcode} />}
      {mode === 'pin' && <><div className="form-note"><Icon name="info" size={15} /><span>A numeric PIN is convenient but has less entropy than a strong password. It protects against casual access, not a targeted offline guess. Your master password remains your stronger recovery option.</span></div><label className="form-field"><span>Choose a PIN (6–12 digits)</span><input className="pin-input" id="options-choose-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={12} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))} placeholder="••••••" /></label></>}
      <button type="submit" className="button primary wide-button" disabled={busy || !passcode || !confirm}>{busy ? 'Deriving without shortcuts…' : mode === 'pin' ? 'Create vault & set PIN' : 'Create my encrypted vault'} <Icon name="chevron" size={16} /></button>
      <div className="alt-choice"><span>{mode === 'pin' ? 'A master password is stronger.' : 'Want a simpler numeric PIN?'}</span><button type="button" className="text-button" onClick={() => { setMode(mode === 'pin' ? 'password' : 'pin'); setPasscode(''); setConfirm(''); setPin(''); setError(''); }}>{mode === 'pin' ? 'Use a master password' : 'Use a PIN instead'}</button></div>
      <p className="auth-footnote"><Icon name="lock" size={12} /> PBKDF2-SHA-256 → AES-256-GCM <span>·</span> 600,000 iterations</p>
      <button type="button" className="theme-toggle" onClick={() => onTheme(resolveTheme(theme) === 'dark' ? 'light' : 'dark')}><Icon name={resolveTheme(theme) === 'dark' ? 'sun' : 'moon'} size={14} />{resolveTheme(theme) === 'dark' ? 'Use light appearance' : 'Use dark appearance'}</button>
    </form><p className="gate-small"><strong>One important thing:</strong> If you forget your master password, nobody can recover your vault. Keep encrypted backups and, for critical accounts, a second authenticator.</p></div>;
}

function estimate(value) {
  if (!value) return { score: 0, label: ' ' };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((p) => p.test(value)).length;
  const bits = value.length * Math.log2(classes >= 4 ? 94 : classes === 3 ? 62 : classes === 2 ? 36 : 26);
  const score = Math.max(1, Math.min(4, Math.ceil(bits / 32 - .65)));
  return { score, label: [' ', 'Basic', 'Fair', 'Strong', 'Excellent'][score] };
}

function Overview({ snap, onAdd, onReview, onEdit, onDelete, onNavigate, onFill, onDismiss }) {
  const [search, setSearch] = useState('');
  const accounts = snap.accounts.filter((a) => [a.issuer, a.accountName, a.site].some((value) => value?.toLowerCase().includes(search.toLowerCase())));
  const drafts = snap.pendingDrafts.filter((draft) => !draft.duplicateOf && Date.now() - draft.detectedAt < 600000);
  return <>
    {drafts.map((draft) => <section className="draft-banner" key={draft.draftId}><span className="draft-icon"><Icon name="shield" size={23} /></span><div><p className="eyebrow">Setup detected · Not saved yet</p><h3>{draft.issuer}</h3><p>{draft.accountName || 'Authenticator account'} on {draft.hostname}. Would you like to save this account?</p></div><div className="draft-buttons"><button className="button" onClick={() => onDismiss(draft)}>Dismiss</button><button className="button primary" onClick={() => onReview(draft.draftId)}>Review &amp; save <Icon name="chevron" size={14} /></button></div></section>)}
    <div className="stat-grid"><div className="stat-card featured"><span className="stat-icon"><Icon name="key" size={20} /></span><div><span className="stat-label">Saved authenticators</span><strong>{snap.accounts.length}</strong><p>{snap.accounts.filter((a) => a.site).length} linked for autofill</p></div></div><div className="stat-card"><span className="stat-icon soft"><Icon name="clock" size={20} /></span><div><span className="stat-label">Auto-lock</span><strong className="stat-word">{LOCK_TIMES.find(([ms]) => ms === snap.settings.autoLockMs)?.[1] ?? 'Custom'}</strong><p>After inactivity <button className="text-link" onClick={() => onNavigate('security')}>Change</button></p></div></div><div className="stat-card"><span className="stat-icon soft"><Icon name="shield" size={20} /></span><div><span className="stat-label">Site detection</span><strong className="stat-word">{snap.settings.detection ? 'Active' : 'Off'}</strong><p><button className="text-link" onClick={() => onNavigate('autofill')}>{snap.settings.detection ? 'Manage autofill' : 'Turn on detection'}</button></p></div></div></div>
    <section className="panel accounts-panel"><div className="panel-heading"><div><h2>Your authenticators</h2><p>Encrypted locally. Codes refresh right here.</p></div><div className="panel-tools"><label className="search-box compact-search"><Icon name="search" size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search accounts" aria-label="Search authenticators" /></label><button className="button primary" onClick={onAdd}><Icon name="plus" size={16} /> Add authenticator</button></div></div>
      {accounts.length === 0 ? <div className="table-empty"><span className="empty-art"><Logo size={37} /></span><h3>{snap.accounts.length ? 'No matching accounts' : 'No accounts here yet'}</h3><p>{snap.accounts.length ? 'Try a different name or website.' : 'Add a service and its setup key to start generating six- or eight-digit codes.'}</p>{!snap.accounts.length && <button className="button primary" onClick={onAdd}><Icon name="plus" size={15} /> Add your first account</button>}</div> : <div className="data-table-wrap"><table className="data-table"><thead><tr><th scope="col">Service</th><th scope="col">Username or label</th><th scope="col">Linked website</th><th scope="col">Code type</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>{accounts.map((account) => <tr key={account.id}><td><div className="table-account"><AccountArt account={account} size={33} /><div><strong>{account.favorite && <Icon name="star" filled size={10} />} {account.issuer}</strong><small>{accountHint(account)}</small></div></div></td><td><span className="table-label">{account.accountName || <span className="dim">No username saved</span>}</span></td><td>{account.site ? <span className="domain-chip"><Icon name="globe" size={12} />{account.site}</span> : <span className="dim">Not linked</span>}</td><td><span className="code-chip">{account.digits} digits <i>·</i> {account.period}s <i>·</i> {account.algorithm.replace('SHA', 'SHA-')}</span></td><td><div className="table-actions">{account.site && <button className="text-link" onClick={() => onFill(account)} title="Fill the open verification field on the active site tab. Detection must be enabled.">Fill now</button>}<button className="icon-button" aria-label={`Edit ${account.issuer}`} title="Edit account" onClick={() => onEdit(account)}><Icon name="edit" size={16} /></button><button className="icon-button table-delete" aria-label={`Delete ${account.issuer}`} title="Delete account" onClick={() => onDelete(account)}><Icon name="trash" size={16} /></button></div></td></tr>)}</tbody></table></div>}
    </section>
    {snap.accounts.length > 0 && <div className="quick-cards"><button className="quick-card" onClick={() => onNavigate('backup')}><span><Icon name="download" size={18} /></span><div><strong>Back up your vault</strong><p>Export an encrypted file you can restore later.</p></div><Icon name="chevron" size={16} /></button><button className="quick-card" onClick={() => onNavigate('trusted')}><span><Icon name="shield" size={18} /></span><div><strong>Trusted autofill</strong><p>{snap.trustedSites.length ? `${snap.trustedSites.length} trusted website${snap.trustedSites.length === 1 ? '' : 's'}` : 'Make verification faster on sites you trust.'}</p></div><Icon name="chevron" size={16} /></button></div>}
  </>;
}

function SecuritySettings({ snap, form, busy, save, refresh, reveal, flash, fail }) {
  const [state, setState] = useState({ ...form });
  useEffect(() => { setState({ ...form }); }, [form.autoLockMs, form.lockMode]);
  const dirty = state.autoLockMs !== form.autoLockMs;
  const [showChange, setShowChange] = useState(false);
  return <div className="settings-grid">
    <section className="panel settings-panel"><div className="panel-heading"><div><h2>Automatic locking</h2><p>When you are away from TOTPly, it seals the vault and clears the in-memory key.</p></div><span className="panel-icon"><Icon name="clock" size={19} /></span></div>
      <div className="form-field"><label htmlFor="auto-lock-time">Lock after inactivity</label><select id="auto-lock-time" value={state.autoLockMs} onChange={(event) => setState((old) => ({ ...old, autoLockMs: Number(event.target.value) }))}>{LOCK_TIMES.map(([ms, label]) => <option value={ms} key={ms}>{label}</option>)}</select><small>A browser restart always requires your passcode. Closing the popup or tab counts as leaving TOTPly.</small></div>
      <div className="panel-action"><button className="button primary" disabled={busy || !dirty} onClick={() => save({ autoLockMs: state.autoLockMs }, 'Auto-lock time updated')}>Save auto-lock time</button>{dirty && <span className="unsaved-dot">Unsaved change</span>}</div>
    </section>
    <section className="panel settings-panel"><div className="panel-heading"><div><h2>Local key protection</h2><p>Every account, website link and draft is encrypted before it is written to disk.</p></div><span className="panel-icon"><Icon name="key" size={19} /></span></div>
      <dl className="spec-list"><div><dt>Cipher</dt><dd>AES-256-GCM <span>authenticated</span></dd></div><div><dt>Key derivation</dt><dd>PBKDF2-HMAC-SHA-256</dd></div><div><dt>Work factor</dt><dd>600,000 iterations <span>new vaults</span></dd></div><div><dt>Salt / IV</dt><dd>128-bit / 96-bit random</dd></div><div><dt>What is stored</dt><dd>IndexedDB ciphertext + settings</dd></div></dl>
      <div className="privacy-note"><Icon name="shield" size={16} /><span>Your master password and raw derived key are never written to persistent extension storage. Unlocked keys live in memory or ephemeral browser session storage until locked or the browser exits.</span></div>
    </section>
    <section className="panel settings-panel full-span"><div className="panel-heading"><div><h2>Change your passcode</h2><p>Switch between a master password and a trusted numeric PIN, or rotate your current credentials.</p></div><button className="button" onClick={() => setShowChange(!showChange)} aria-expanded={showChange}><Icon name="key" size={15} />{showChange ? 'Close' : 'Change passcode'}</button></div>{showChange ? <PasscodeChange currentMode={snap.lockType} onDone={async (result) => { if (result.pendingPinReveal) reveal(await command('vault.peekPin').catch(() => null)); else reveal(null); setShowChange(false); await refresh(); flash('Passcode changed. Your vault was re-encrypted.'); }} /> : <div className="security-tip"><Icon name="info" size={17} /><span>Using a <strong>{snap.lockType === 'pin' ? 'numeric PIN' : 'master password'}</strong>. {snap.lockType === 'pin' ? 'A PIN is quick to type, but it is easier to guess. Your original master password still unlocks the vault.' : 'A long passphrase is the strongest protection for an offline vault.'}</span></div>}</section>
  </div>;
}

function PasscodeChange({ currentMode, onDone }) {
  const [current, setCurrent] = useState('');
  const [replacement, setReplacement] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mode, setMode] = useState(currentMode === 'pin' ? 'pin' : 'password');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [strength, setStrength] = useState({ score: 0, label: '' });
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (replacement !== confirm) { setError('The new passcodes do not match.'); return; }
    setBusy(true); setError('');
    try { await onDone(await command('vault.changePasscode', { current, replacement, lockType: mode })); }
    catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }
  return <form className="change-form" onSubmit={submit}>
    {error && <div className="form-alert" role="alert"><Icon name="alert" size={15} /><span>{error}</span></div>}
    <div className="field-grid two"><PasswordInput id="options-current-passcode" label={currentMode === 'pin' ? 'Current PIN or master password' : 'Current master password'} value={current} onChange={setCurrent} autoComplete="current-password" /><label className="form-field"><span>New passcode type</span><select value={mode} onChange={(event) => { setMode(event.target.value); setReplacement(''); setConfirm(''); }}><option value="password">Master password (recommended)</option><option value="pin">Trusted numeric PIN (6–12 digits)</option></select></label></div>
    <div className="field-grid two"><PasswordInput id="options-new-passcode-change" label={mode === 'pin' ? 'New PIN (6–12 digits)' : 'New master password'} value={replacement} onChange={mode === 'pin' ? (value) => setReplacement(value.replace(/\D/g, '').slice(0, 12)) : setReplacement} onStrength={setStrength} autoComplete="new-password" /><PasswordInput id="options-confirm-new" label="Confirm new passcode" value={confirm} onChange={setConfirm} autoComplete="new-password" /></div>
    {mode === 'password' && <PasscodeMeter strength={strength} passcode={replacement} />}
    <div className="form-note"><Icon name="info" size={15} /><span>Your vault will be re-encrypted with a new random salt and key. Any other unlocked browser session for this vault will need the new passcode at its next lock. Encrypted backup files keep their own separate password.</span></div>
    <div className="panel-action"><button className="button primary" disabled={busy || !current || !replacement || !confirm || (mode === 'password' && replacement.length < 12)}>{busy ? 'Re-encrypting vault…' : 'Re-encrypt & change passcode'}</button></div>
  </form>;
}

function AutofillSettings({ snap, form, busy, save, toggleDetection, refresh }) {
  const [state, setState] = useState(form);
  useEffect(() => { setState(form); }, [form]);
  const allowed = snap.prefs?.detection;
  return <div className="settings-grid">
    <section className="panel settings-panel full-span"><div className="panel-heading"><div><h2>Website detection</h2><p>TOTPly looks for setup QR codes, labelled setup keys and verification fields on HTTPS pages and loopback HTTP apps only. Nothing is read from HTTP sites on the network.</p></div><span className={`feature-state ${form.detection ? 'on' : ''}`}><span className="status-dot" />{form.detection ? 'Enabled' : 'Off'}</span></div>
      <Toggle checked={form.detection} disabled={busy} onChange={toggleDetection} label="Detect authenticator setups and verification fields" description="Requires the optional website access permission for https://*/* and http://*/*. Without it, TOTPly stays dormant on every website. You can upload a QR screenshot from the popup instead." />
      <div className="permission-note"><Icon name="info" size={16} /><span><strong>Why all-sites access?</strong> You may enroll any website and log in to any website with a saved account. Chrome and Firefox only let an extension read pages you have explicitly granted. TOTPly does not collect browsing history and only performs local matching. Disabling this relinquishes the permission.</span></div>
    </section>
    <section className="panel settings-panel"><div className="panel-heading"><div><h2>Code autofill</h2><p>Fill only when you want. TOTPly never presses Verify, Enter, or submits a form.</p></div></div>
      <fieldset className="radio-group" disabled={!form.detection || !allowed || busy}><legend className="sr-only">Autofill behavior</legend>{[['ask', 'Ask me every time', 'Show the issuer and username, then wait for your explicit approval before filling.'], ['trusted', 'Automatic on trusted sites', 'Only when a trusted site has exactly one matching saved account. All other sites still ask.'], ['off', 'Do not fill', 'Continue detecting setups, but never fill codes on websites.']].map(([value, label, description]) => <label key={value} className={`radio-card ${form.autofill === value ? 'selected' : ''}`}><input type="radio" name="autofill-mode" value={value} checked={form.autofill === value} onChange={() => save({ autofill: value }, 'Autofill preference updated')} /><span className="radio-dot" /><span><strong>{label}</strong><small>{description}</small></span></label>)}</fieldset>
      <p className="field-help">“Trusted website” means the root domain plus one domain level (for example <code>accounts.example.com</code> is on <code>example.com</code>), never a look-alike suffix. A website you visit <strong>cannot</strong> request codes for another domain.</p>
    </section>
    <section className="panel settings-panel"><div className="panel-heading"><div><h2>Fill timing &amp; refresh</h2><p>Balance speed with confidence. A changed code replaces only the digits TOTPly itself filled.</p></div></div>
      <div className="form-field"><label htmlFor="fill-delay">Wait before filling</label><select id="fill-delay" disabled={busy} value={form.fillDelayMs} onChange={(event) => save({ fillDelayMs: Number(event.target.value) }, 'Fill timing updated')}>{FILL_DELAYS.map(([ms, label]) => <option key={ms} value={ms}>{label}</option>)}</select></div>
      <div className="refresh-preview"><span className="refresh-orb"><Icon name="refresh" size={19} /></span><div><strong>Expiry-aware refresh</strong><p>TOTPly refreshes only the code it filled when a new time window begins. If you type or edit the field, it stops touching it. Navigating away cancels the fill.</p></div></div>
    </section>
    <section className="panel settings-panel full-span"><div className="panel-heading"><div><h2>How matching works</h2><p>Your account’s website link decides which codes can be filled.</p></div></div><div className="match-steps"><div><span>01</span><strong>Recognize the form</strong><p>A single code field or six/eight one-character boxes.</p></div><div><span>02</span><strong>Match by root domain</strong><p>Multiple accounts? TOTPly asks you to choose one.</p></div><div><span>03</span><strong>Fill, never submit</strong><p>Only the background generates the short-lived code.</p></div></div></section>
  </div>;
}

function TrustedSettings({ snap, form, busy, value, setValue, add, remove, openAutofill, save }) {
  return <div className="settings-grid"><section className="panel settings-panel full-span"><div className="panel-heading"><div><h2>Trusted autofill websites</h2><p>Automatic filling is limited to these domains. Even here, it needs an unlocked vault, a single linked account and enabled autofill on the website.</p></div><span className="panel-icon"><Icon name="shield" size={19} /></span></div>
    <div className={`trusted-status ${form.detection && form.autofill === 'trusted' ? 'ready' : ''}`}><span className="status-dot" /><div><strong>{!form.detection ? 'Website detection is currently off.' : form.autofill !== 'trusted' ? 'Autofill is set to ask, not auto-fill.' : 'Trusted autofill is ready for the domains below.'}</strong><p>{!form.detection ? 'You can prepare this list now. Enable detection and autofill to use it.' : form.autofill !== 'trusted' ? 'Add domains here, then choose “Automatic on trusted sites” in Detection & autofill.' : 'Each login is still protected by a single matching domain, an unlocked vault and code refresh.'}</p></div>{form.detection && form.autofill !== 'trusted' && <button className="button primary small-button" disabled={busy} onClick={() => save({ autofill: 'trusted' }, 'Automatic autofill enabled for trusted sites')}>Enable trusted autofill</button>}{!form.detection && <button className="button small-button" onClick={openAutofill}>Open autofill settings</button>}</div>
    <form className="trusted-form" onSubmit={add}><label className="form-field" htmlFor="trusted-domain"><span>Add a website</span><div className="trusted-input"><Icon name="globe" size={16} /><input id="trusted-domain" placeholder="example.com" value={value} onChange={(event) => setValue(event.target.value.replace(/[^a-zA-Z0-9.-]/g, '').toLowerCase())} autoComplete="off" spellCheck="false" maxLength={253} /></div><small>Enter the root domain only, such as <code>github.com</code>. Subdomains resolve to it automatically. No paths or wildcards.</small></label><button type="submit" className="button primary" disabled={busy || !value.trim()}><Icon name="plus" size={15} /> Add trusted site</button></form>
    {snap.trustedSites.length > 0 ? <div className="trusted-list"><div className="trusted-list-head"><span>Domain</span><span>{snap.trustedSites.length} of 100</span></div>{snap.trustedSites.map((site) => <div className="trusted-row" key={site}><span className="site-avatar"><Icon name="globe" size={16} /></span><strong>{site}</strong><span className="site-state"><Icon name="shield" size={12} /> {form.detection && form.autofill === 'trusted' ? (snap.accounts.some((a) => a.site === site) ? 'Trusted' : 'Trusted · No linked account') : 'Saved, inactive'}</span><button className="text-button remove-trusted" onClick={() => remove(site)}><Icon name="trash" size={13} /> Remove</button></div>)}</div> : <div className="trusted-empty"><span><Icon name="shield" size={27} /></span><h3>No trusted sites yet</h3><p>Every matching verification prompt will ask for your approval. Add a domain above if you would like to make logins a little faster.</p></div>}
    <div className="permission-note"><Icon name="info" size={16} /><span><strong>Some sites don’t fit approval-only flows.</strong> Setup detection and trusted autofill are opt-in. Never add banking, password managers or sites you do not recognize. To stop all autofill instantly, disable detection in the previous tab.</span></div>
  </section></div>;
}

function BackupSettings({ snap, refresh, flash, fail }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [strength, setStrength] = useState({ score: 0, label: '' });
  const [exporting, setExporting] = useState(false);
  const [importPassword, setImportPassword] = useState('');
  const [preview, setPreview] = useState(null);
  const [file, setFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const backupInput = useRef(null);
  async function exportBackup(event) {
    event.preventDefault();
    if (exporting) return;
    if (password !== confirm) { fail({ message: 'Backup passwords do not match.' }); return; }
    setExporting(true);
    try {
      const text = await command('backup.export', { passphrase: password });
      const date = new Date().toISOString().slice(0, 10);
      createDownload(`totply-encrypted-backup-${date}.json`, text);
      setPassword(''); setConfirm(''); setStrength({ score: 0, label: '' });
      flash('Encrypted backup downloaded. Store it somewhere safe.');
    } catch (problem) { fail(problem); } finally { setExporting(false); }
  }
  async function chooseFile(event) {
    const chosen = event.target.files?.[0]; event.target.value = '';
    if (!chosen) return;
    setImportError(''); setPreview(null); setFile(null);
    try {
      if (chosen.size > 12_000_000) throw new Error('That file is larger than 12 MB.');
      const text = await readTextFile(chosen, 12_000_000);
      let header;
      try { header = JSON.parse(text); } catch { throw new Error('Choose a TOTPly encrypted backup (.json). Plain or unrelated files are not accepted.'); }
      if (header?.format !== 'totply-encrypted-backup' || header?.version !== 1) throw new Error('This is not a TOTPly encrypted backup.');
      setFile({ text, name: chosen.name }); setImportPassword('');
    } catch (problem) { setImportError(problem.message); }
  }
  async function previewImport(event) {
    event.preventDefault();
    if (!file || !importPassword || importing) return;
    setImporting(true); setImportError('');
    try {
      // Preview only. Encrypted backup is decrypted in memory by the background; accounts are not written until the user confirms.
      const result = await command('backup.preview', { text: file.text, passphrase: importPassword });
      setPreview(result);
    } catch (problem) { setImportError(problem.message); } finally { setImporting(false); }
  }
  async function merge() {
    if (!file || !preview || importing) return;
    setImporting(true); setImportError('');
    try { const result = await command('backup.import', { text: file.text, passphrase: importPassword }); await refresh(); setPreview(null); setFile(null); setImportPassword(''); flash(`Backup restored: ${result.added} added, ${result.skipped} already present`); } catch (problem) { setImportError(problem.message); } finally { setImporting(false); }
  }
  return <div className="backup-columns"><section className="panel settings-panel"><div className="panel-heading"><div><h2>Export encrypted backup</h2><p>Take your accounts with you, without exposing them.</p></div><span className="panel-icon"><Icon name="download" size={19} /></span></div><div className="backup-art"><span><Icon name="shield" size={23} /></span><div><strong>{snap.accounts.length} account{snap.accounts.length === 1 ? '' : 's'} ready to protect</strong><p>AES-256-GCM authenticated encryption · fresh salt &amp; nonce per export</p></div></div>
    <form className="form-stack" onSubmit={exportBackup}>{snap.accounts.length === 0 && <div className="form-note"><Icon name="info" size={15} /><span>You can export an empty vault. Add accounts first if you intend to migrate them.</span></div>}<PasswordInput id="backup-password" label="Backup password (separate from your vault passcode)" value={password} onChange={(value) => { setPassword(value); setStrength(estimate(value)); }} onStrength={setStrength} placeholder="At least 12 characters" autoComplete="new-password" /><PasscodeMeter strength={strength} passcode={password} /><PasswordInput id="backup-confirm" label="Confirm backup password" value={confirm} onChange={setConfirm} placeholder="Repeat the backup password" autoComplete="new-password" /><div className="form-note"><Icon name="info" size={15} /><span>Save this password in a password manager. TOTPly does not store it. If you lose it, the backup cannot be decrypted. Keep the exported file private: it contains your encrypted setup secrets.</span></div><button className="button primary" type="submit" disabled={exporting || !password || !confirm || password !== confirm}>{exporting ? 'Encrypting backup…' : 'Download encrypted backup'}<Icon name="download" size={15} /></button></form></section>
    <section className="panel settings-panel"><div className="panel-heading"><div><h2>Restore from backup</h2><p>Merge encrypted accounts into this unlocked vault.</p></div><span className="panel-icon"><Icon name="upload" size={19} /></span></div>
      <input ref={backupInput} type="file" accept=".json,application/json" hidden onChange={chooseFile} aria-label="Choose encrypted TOTPly backup" />
      {!file && <button type="button" className="drop-zone" onClick={() => backupInput.current?.click()}><span><Icon name="upload" size={22} /></span><strong>Choose an encrypted backup</strong><p>Select the <code>totply-encrypted-backup-*.json</code> file you exported.</p></button>}
      {importError && <div className="form-alert" role="alert"><Icon name="alert" size={15} /><span>{importError}</span></div>}
      {file && !preview && <form className="form-stack import-preview" onSubmit={previewImport}><div className="file-pill"><Icon name="shield" size={16} /><div><strong>{file.name}</strong><small>Encrypted TOTPly backup · checked locally</small></div><button type="button" className="icon-button" aria-label="Remove selected backup" onClick={() => { setFile(null); setImportPassword(''); setImportError(''); }}><Icon name="close" size={15} /></button></div><PasswordInput id="import-password" label="Backup password" value={importPassword} onChange={setImportPassword} autoFocus placeholder="Password used when exporting" autoComplete="off" /><button className="button primary" type="submit" disabled={importing || !importPassword}>{importing ? 'Verifying & decrypting…' : 'Decrypt & review accounts'}<Icon name="shield" size={15} /></button><p className="field-help">The backup password is verified by AES-GCM authentication. Your current vault stays untouched until you confirm the restore.</p></form>}
      {preview && <div className="import-preview"><div className="form-alert restored"><Icon name="checkCircle" size={17} /><span><strong>Backup authenticated.</strong> Review the accounts that will be merged. Existing accounts stay as they are.</span></div><div className="import-list">{preview.accounts.slice(0, 40).map((account, index) => <div key={`${account.id}-${index}`}><AccountArt account={account} size={28} /><span><strong>{account.issuer}</strong><small>{account.accountName || 'No username'} · {account.site || 'Not linked'}</small></span></div>)}{preview.accounts.length > 40 && <p>+ {preview.accounts.length - 40} more accounts</p>}</div><div className="restore-counts"><span><strong>{preview.newCount}</strong> new</span><span><strong>{preview.duplicateCount}</strong> already present, skipped</span></div>{importError && <div className="form-alert" role="alert"><Icon name="alert" size={15} /><span>{importError}</span></div>}<div className="panel-action"><button className="button" disabled={importing} onClick={() => { setPreview(null); setImportError(''); }}>Back</button><button className="button primary" disabled={importing || preview.newCount === 0} onClick={merge}>{importing ? 'Encrypting changes…' : `Restore ${preview.newCount} account${preview.newCount === 1 ? '' : 's'}`}</button></div></div>}
      <div className="backup-facts"><span><Icon name="lock" size={14} /> Always encrypted - never plaintext CSV or JSON</span><span><Icon name="checkCircle" size={14} /> Merges safely; duplicate accounts are skipped</span><span><Icon name="info" size={14} /> For a forgotten master password, use this encrypted backup or a recovery method from your services</span></div>
    </section></div>;
}

function AppearanceSettings({ form, busy, save, themeHook }) {
  return <div className="settings-grid"><section className="panel settings-panel"><div className="panel-heading"><div><h2>Appearance</h2><p>Choose a calm, focused look for your popup and settings pages.</p></div><span className="panel-icon"><Icon name="sun" size={19} /></span></div><fieldset className="theme-options" disabled={busy}><legend className="sr-only">Color theme</legend>{[['light', 'Light', 'Warm paper and evergreen'], ['dark', 'Dark', 'Quiet forest at night'], ['system', 'System', 'Match your device appearance']].map(([id, label, description]) => <label className={form.theme === id ? 'selected' : ''} key={id}><input type="radio" name="theme" value={id} checked={form.theme === id} onChange={() => { themeHook.setTheme(id); save({ theme: id }, 'Theme updated'); }} /><span className={`theme-swatch ${id}`}><i /><i /><i /></span><span><strong>{label}</strong><small>{description}</small></span></label>)}</fieldset></section>
    <section className="panel settings-panel"><div className="panel-heading"><div><h2>Notifications &amp; prompts</h2><p>Use helpful confirmations for account actions and fills. You can still approve an on-page prompt when OS notifications are off.</p></div><span className="panel-icon"><Icon name="info" size={19} /></span></div><Toggle checked={form.notifications} disabled={busy} onChange={(checked) => save({ notifications: checked }, 'Notification preference updated')} label="Show TOTPly notifications" description="OS notifications for saved accounts, unlocked vault, and filled codes. Setup and verification prompts also stay available on the page." /><div className="notifications-preview"><div><span className="notify-mark"><Logo size={22} /></span><div><small>TOTPly · now</small><strong>Code filled - nothing was submitted</strong><p>A short confirmation, never your code or account secret.</p></div></div></div><p className="field-help">Interactive prompts inside the popup, options and detected pages remain under your control. TOTPly never sends notifications through a remote server.</p></section>
    <section className="panel settings-panel full-span"><div className="panel-heading"><div><h2>Keyboard shortcuts</h2><p>Open the popup from the toolbar or quickly seal your vault.</p></div></div><div className="shortcut-list"><div><span>Open TOTPly</span><span><kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>T</kbd></span></div><div><span>Lock vault</span><span><kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd></span></div><div><span>Fill on the active website</span><span><kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd></span></div><div><span>Search accounts in popup</span><span><kbd>/</kbd></span></div></div><p className="field-help">Browser shortcuts can be customized or reassigned. Visit <code>chrome://extensions/shortcuts</code> in Chrome or <code>about:addons</code> → gear → Manage Extension Shortcuts in Firefox. Extension shortcuts may not work on browser-internal pages.</p></section></div>;
}
