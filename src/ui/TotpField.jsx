import { useEffect, useRef, useState } from 'react';
import { generateCodes } from './api.js';
import { Icon } from './Icon.jsx';

/**
 * Codes are generated on demand by the background and exist only in this component's
 * memory. Only the newest 1–2 fields render a code: this bounds per-tick WebCrypto work
 * when an account vault has hundreds of entries.
 */
export function TotpField({ account, now, urgentLock, copied, onCopy, compact = false }) {
  const [code, setCode] = useState(null);
  const [error, setError] = useState('');
  const request = useRef(0);
  useEffect(() => {
    let cancelled = false;
    setError('');
    generateCodes([account.id]).then((data) => {
      if (!cancelled) setCode(days(data.codes[0], data.now));
    }).catch((problem) => {
      if (cancelled) return;
      setCode(null);
      setError(problem.message);
      if (problem.code === 'LOCKED') urgentLock?.();
    });
    return () => { cancelled = true; };
  }, [account.id, now, urgentLock]);
  const display = groupCode(code?.code ?? '•'.repeat(account.digits), account.digits);
  const seconds = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 1000)) : account.period;
  const fraction = code ? Math.max(0, Math.min(1, (code.expiresAt - now) / code.periodMs)) : 0;
  const urgent = code && seconds <= 5;
  return <div className={`totp ${compact ? 'compact' : ''}`}>
    <div className="code-row">
      <span className={`code ${code ? '' : 'loading'}`} aria-label={code ? `Code ${spell(account.digits)}` : 'Loading current code'}>{display}</span>
      {!compact && <button type="button" className={`icon-button copy-button ${copied ? 'copied' : ''}`} disabled={!code} onClick={() => onCopy(code.code)} aria-label={`Copy ${account.issuer} code`} title="Copy current code">
        <Icon name={copied ? 'check' : 'copy'} size={16} /><span>{copied ? 'Copied' : 'Copy'}</span>
      </button>}
      {compact && <button type="button" className={`icon-button copy-button ${copied ? 'copied' : ''}`} disabled={!code} onClick={() => onCopy(code.code)} aria-label={`Copy ${account.issuer} code`} title="Copy current code">
        <Icon name={copied ? 'check' : 'copy'} size={15} />
      </button>}
    </div>
    {error ? <p className="code-error">{error}</p> : <div className="totp-footer">
      <span className="countdown" aria-live="off" aria-label={`Code refreshes in ${seconds} seconds`}>{code ? `${seconds}s` : '—'}</span>
      <span className="timer-track" aria-hidden="true"><span className={`timer-fill ${urgent ? 'urgent' : ''}`} style={{ transform: `scaleX(${fraction})` }} /></span>
      <span className="code-meta">{account.algorithm === 'SHA1' ? 'SHA-1' : account.algorithm} <span className="dot-sep">/</span> {account.period}s</span>
    </div>}
  </div>;
}

function days(fresh, now) {
  return { ...fresh, remainingMs: fresh.expiresAt - now };
}

function groupCode(code, digits) {
  return digits === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

function spell(digits) {
  return digits === 8 ? '8 digits' : '6 digits';
}
