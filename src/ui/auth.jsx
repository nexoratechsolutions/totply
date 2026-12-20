import { useEffect, useState } from 'react';
import { Icon } from './Icon.jsx';

export function useStoredTheme() {
  const [theme, setThemeState] = useState(() => {
    try { const value = localStorage.getItem('totply.theme'); return ['light', 'dark', 'system'].includes(value) ? value : 'light'; } catch { return 'light'; }
  });
  const setTheme = (value) => {
    if (!['light', 'dark', 'system'].includes(value)) return;
    setThemeState(value);
    try { localStorage.setItem('totply.theme', value); } catch { /* UI preference only. */ }
  };
  useEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme; }, [theme]);
  return { theme, setTheme };
}

// Static file assets live beside the built pages; never invoke the dev server or fetch them through JS.
export const fontStyles = ":root { --ui-font: 'Manrope Variable', 'Manrope', 'Segoe UI', system-ui, sans-serif; --mono: 'JetBrains Mono Variable', 'JetBrains Mono', Consolas, monospace; }\nbody { font-family: var(--ui-font) !important; }\n@font-face { font-family: 'Manrope Variable'; font-style: normal; font-display: swap; font-weight: 200 800; src: url('/fonts/manrope.woff2') format('woff2'); }\n@font-face { font-family: 'JetBrains Mono Variable'; font-style: normal; font-display: swap; font-weight: 100 800; src: url('/fonts/jetbrains-mono.woff2') format('woff2'); }\n";

/** Heuristic guidance only. Vault acceptance is by length/type, not a strength score. */
export function estimatePassphrase(value) {
  if (!value) return { score: 0, label: ' ' };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(value)).length;
  const pool = classes >= 4 ? 94 : classes === 3 ? 62 : classes === 2 ? 36 : 26;
  const entropy = value.length * Math.log2(pool);
  const score = Math.max(1, Math.min(4, Math.ceil(entropy / 32 - .65)));
  return { score, label: [' ', 'Basic', 'Fair', 'Strong', 'Excellent'][score] };
}

export function PasswordInput({ id, label, value, onChange, placeholder, autoComplete = 'off', onStrength, autoFocus = false, hint, ...rest }) {
  const [show, setShow] = useState(false);
  return <label className="form-field" htmlFor={id}><span>{label}</span><div className="password-wrap"><input id={id} name={id} type={show ? 'text' : 'password'} autoFocus={autoFocus} autoComplete={autoComplete} spellCheck="false" autoCapitalize="none" value={value} placeholder={placeholder} onChange={(event) => { onChange(event.target.value); if (onStrength) setStrengthLevel(onStrength, event.target.value); }} {...rest} /><button type="button" className="password-eye" aria-label={show ? 'Hide entered text' : 'Show entered text'} title={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)}><Icon name={show ? 'eyeOff' : 'eye'} size={16} /></button></div>{hint}</label>;
}

function setStrengthLevel(onStrength, value) { onStrength(estimatePassphrase(value)); }

export function PasscodeMeter({ strength, passcode }) {
  return <div className={`strength strength-${strength.score}`} aria-live="polite"><div className="strength-bars" aria-hidden="true">{[1, 2, 3, 4].map((n) => <i key={n} className={n <= strength.score ? 'on' : ''} />)}</div><span>{passcode ? strength.label : 'Aim for a long, unique passphrase.'}</span>{passcode ? <small>{passcode.length} chars</small> : null}</div>;
}
