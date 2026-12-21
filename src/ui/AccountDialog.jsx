import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon.jsx';
import { AccountArt } from './AccountArt.jsx';
import { readFileAsDataUrl } from './files.js';
import { siteFromInput } from '../core/domains.js';

const blank = { issuer: '', accountName: '', secret: '', algorithm: 'SHA1', digits: 6, period: 30, site: '', notes: '', icon: '' };
const MAX_ICON_CHARS = 380000;

export async function fitCustomIcon(file) {
  if (!/^image\/(?:png|jpeg|webp|gif)$/.test(file.type) || file.size > 4_000_000) throw new Error('Choose a PNG, JPEG, WebP or GIF up to 4 MB.');
  const url = await readFileAsDataUrl(file);
  try {
    const image = await new Promise((resolve, reject) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = () => reject(new Error('That image cannot be read.')); el.src = url; });
    const side = 96;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, side, side);
    // Re-encode locally so uploaded icons cannot contain metadata, scripts or SVG payloads.
    const result = canvas.toDataURL('image/webp', 0.9);
    if ((/^data:image\/webp;base64,/.test(result) ? result : canvas.toDataURL('image/png')).length > MAX_ICON_CHARS) throw new Error('That icon is too large. Try a simpler image.');
    return /^data:image\/webp;base64,/.test(result) ? result : canvas.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

export function AccountDialog({ mode, account, draftId, onClose, onSaved }) {
  const [form, setForm] = useState({ ...blank, ...(account ? { ...account, secret: '', icon: account.icon ?? '' } : {}) });
  const [phase, setPhase] = useState('edit');
  const [reviewDraft, setReviewDraft] = useState(null);
  const [error, setError] = useState('');
  const [removeIcon, setRemoveIcon] = useState(false);
  const [replace, setReplace] = useState(false);
  const dialog = useRef(null);
  const editing = mode === 'edit';
  const reviewing = mode === 'review';
  const saving = phase === 'saving';

  useEffect(() => {
    if (!reviewing || !draftId) return;
    let alive = true;
    import('./api.js').then(({ command }) => command('draft.get', { draftId })).then((data) => {
      if (!alive) return;
      setReviewDraft(data);
      setForm({ ...blank, issuer: data.draft.issuer, accountName: data.draft.accountName, site: data.draft.site });
      setReviewDraft(data);
      if (!data.draft.site) import('./api.js').then(({ command }) => command('site.current')).then((site) => { if (alive && site) setForm((old) => old.site ? old : { ...old, site }); }).catch(() => {});
    }).catch((problem) => { if (alive) { setError(problem.message); setPhase('blocked'); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (mode !== 'add') return undefined;
    let alive = true;
    import('./api.js').then(({ command }) => command('site.current')).then((site) => {
      if (alive && site) setForm((old) => old.site ? old : { ...old, site });
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const previous = document.activeElement;
    const first = dialog.current?.querySelector('input, select, textarea');
    first?.focus();
    return () => { previous?.focus?.(); };
  }, [phase === 'edit' && (reviewing ? reviewDraft : true)]);

  function change(key) {
    return (event) => {
      const value = key === 'digits' || key === 'period' ? Number(event.target.value) : event.target.value;
      setForm((old) => ({ ...old, [key]: value }));
      setError('');
    };
  }

  async function changeIcon(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try { const icon = await fitCustomIcon(file); setForm((old) => ({ ...old, icon })); setRemoveIcon(false); setError(''); }
    catch (problem) { setError(problem.message); }
  }

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    if (!form.issuer.trim()) { setError('Give this account a service name.'); return; }
    if (!Number.isInteger(form.period) || form.period < 5 || form.period > 300) { setError('Period must be a whole number from 5 to 300 seconds.'); return; }
    if (!reviewing && !editing && form.secret.replace(/[\s-]+/g, '').length < 16) { setError('Enter the base32 setup secret from the website. It must be at least 16 characters.'); return; }
    if (form.site.trim() && !siteFromInput(form.site)) { setError('Use a website name like example.com.'); return; }
    setPhase('saving'); setError('');
    try {
      const { command } = await import('./api.js');
      const supplied = { issuer: form.issuer, accountName: form.accountName || '', algorithm: form.algorithm, digits: form.digits, period: form.period, site: form.site || '', notes: form.notes || '', icon: removeIcon ? '' : form.icon || '' };
      if (!reviewing || form.secret) supplied.secret = form.secret.replace(/[\s-]+/g, '').toUpperCase();
      // Editing account metadata preserves the saved secret. Entering a new one intentionally replaces it.
      const result = await command('account.save', { account: supplied, accountId: editing ? account.id : undefined, draftId: reviewing ? draftId : undefined, site: reviewing ? form.site : undefined, keepIcon: editing && !removeIcon });
      await onSaved(result);
      onClose();
    } catch (problem) { setError(problem.message); setPhase('edit'); }
  }

  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section className="dialog account-dialog" role="dialog" aria-modal="true" aria-labelledby="account-dialog-title" ref={dialog} onKeyDown={(event) => {
      if (event.key === 'Escape' && !saving) { event.stopPropagation(); onClose(); }
      if (event.key === 'Tab') {
        const nodes = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
        if (!nodes.length) return;
        if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1).focus(); }
        else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0].focus(); }
      }
    }}>
      <div className="dialog-heading"><div><p className="eyebrow">{reviewing ? 'Setup offer · Review first' : editing ? 'Vault account' : 'Add an account'}</p><h2 id="account-dialog-title">{reviewing ? 'Save this authenticator?' : editing ? 'Edit authenticator' : 'New authenticator'}</h2></div><button type="button" className="icon-button" onClick={() => !saving && onClose()} aria-label="Close dialog"><Icon name="close" /></button></div>
      {reviewing && <div className="privacy-note"><Icon name="shield" size={16} /><span>Detected on <strong>{form.site}</strong>. Check the service, account and secret match the site you intended to enroll. Reviewing does not save anything.</span></div>}
      {phase === 'blocked' ? <div className="form-stack"><p className="form-error" role="alert">{error}</p><div className="dialog-actions"><button type="button" className="button primary" onClick={onClose}>Close</button></div></div> : <form onSubmit={submit} className="form-stack" noValidate>
        {reviewing && <div className="review-identity"><AccountArt account={{ issuer: form.issuer || reviewDraft?.draft?.issuer || '?', icon: '' }} size={40} /><div><strong>{form.issuer || reviewDraft?.draft?.issuer || 'Reading setup…'}</strong><span>{form.accountName || 'Authenticator account'} · {form.site}</span></div></div>}
        {reviewing && !reviewDraft && !error && <p className="form-hint">Opening your encrypted vault…</p>}
        <div className="field-grid two"><label className="form-field"><span>Service <em>Required</em></span><input name="issuer" placeholder="e.g. GitHub" value={form.issuer} onChange={change('issuer')} maxLength={80} autoComplete="off" spellCheck="false" /></label><label className="form-field"><span>Account username <small>Optional</small></span><input name="accountName" placeholder="e.g. you@example.com" value={form.accountName} onChange={change('accountName')} maxLength={120} autoComplete="off" spellCheck="false" /></label></div>
        {!editing && !reviewing && <label className="form-field"><span>Setup secret <em>Required</em></span><input name="secret" type="password" placeholder="Base32 key from the website" value={form.secret} onChange={change('secret')} maxLength={2048} autoComplete="off" spellCheck="false" autoCapitalize="characters" /><small>Usually found beside the QR code. Spaces are accepted. The key stays encrypted on this device.</small></label>}
        {editing && <p className="form-hint"><Icon name="key" size={14} /> The saved secret stays unchanged. <label className="inline-switch">Replace secret<input type="checkbox" checked={form.secret !== '' || replace} onChange={(event) => { setReplace(event.target.checked); if (!event.target.checked) setForm((old) => ({ ...old, secret: '' })); }} /></label></p>}
        {editing && replace && <label className="form-field"><span>New setup secret</span><input name="secret" type="password" placeholder="Paste the new base32 key" value={form.secret} onChange={change('secret')} maxLength={2048} autoComplete="off" spellCheck="false" /></label>}
        <div className="field-grid three"><label className="form-field"><span>Website</span><input name="site" placeholder="example.com" value={form.site} onChange={change('site')} maxLength={210} autoComplete="off" spellCheck="false" /><small>Links codes to this domain for autofill.</small></label><label className="form-field"><span>Digits</span><select name="digits" value={form.digits} onChange={change('digits')}><option value={6}>6 digits</option><option value={8}>8 digits</option></select></label><label className="form-field"><span>Period</span><input name="period" type="number" min={5} max={300} step={1} value={form.period} onChange={change('period')} required /></label></div>
        <div className="field-grid two"><label className="form-field"><span>Algorithm</span><select name="algorithm" value={form.algorithm} onChange={change('algorithm')}><option value="SHA1">SHA-1 (standard)</option><option value="SHA256">SHA-256</option><option value="SHA512">SHA-512</option></select></label><div className="form-field"><span>Custom icon <small>Optional</small></span><div className="icon-picker"><AccountArt account={{ issuer: form.issuer || '?', icon: removeIcon ? '' : form.icon }} size={34} /><label className="button small-button">Choose image<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={changeIcon} hidden /></label>{(form.icon || account?.icon) && <button type="button" className="text-button" onClick={() => { setForm((old) => ({ ...old, icon: '' })); setRemoveIcon(true); }}>Remove</button>}</div><small>Resized locally to 96 × 96.</small></div></div>
        {reviewing && reviewDraft?.uri && <details className="advanced"><summary>Authenticator details &amp; QR export</summary><div className="secret-box"><div><span>Manual entry key</span><code data-testid="manual-key">{groupSecret(reviewDraft.uri)}</code></div><button type="button" className="icon-button" aria-label="Copy manual key" onClick={() => navigator.clipboard.writeText(new URL(reviewDraft.uri).searchParams.get('secret') ?? '')}><Icon name="copy" size={15} /></button></div><button type="button" className="button" onClick={async () => { const { downloadEnrollmentQr } = await import('./files.js'); await downloadEnrollmentQr(reviewDraft.uri, form.issuer || 'account'); }}><Icon name="download" size={15} /> Save QR to enroll another device</button><p>This QR contains the setup secret. Keep it private and delete it after use. TOTPly itself never uploads it.</p></details>}
        {!reviewing && <label className="form-field"><span>Notes <small>Optional, encrypted</small></span><textarea name="notes" rows={2} maxLength={300} placeholder="Recovery details or a reminder" value={form.notes} onChange={change('notes')} /></label>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" className="button" disabled={saving} onClick={onClose}>{reviewing ? 'Not now' : 'Cancel'}</button><button type="submit" className="button primary" disabled={saving || reviewing && !reviewDraft}>{saving ? 'Encrypting…' : reviewing ? 'Save account' : editing ? 'Save changes' : 'Add authenticator'}</button></div>
        {reviewing && <p className="center-hint"><Icon name="lock" size={11} /> AES-256-GCM encrypted locally. Nothing is sent to TOTPly or NexoraTech.</p>}
      </form>}
    </section>
  </div>;
}

function groupSecret(uri) {
  try { return (new URL(uri).searchParams.get('secret') ?? '').replace(/(.{4})/g, '$1 ').trim(); } catch { return ''; }
}
