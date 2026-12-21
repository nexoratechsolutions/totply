import { useEffect, useState } from 'react';
import { Icon } from './Icon.jsx';

export const THEME_VALUES = ['light', 'dark', 'system'];

/** Resolve the stored theme preference to the concrete look currently in effect. */
export function resolveTheme(theme) {
  if (theme === 'dark' || theme === 'light') return theme;
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch { return 'light'; }
}

/** Apply the theme preference to the page; "system" follows the browser/OS color scheme live. */
export function applyTheme(theme) {
  const resolved = resolveTheme(theme);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = theme;
  document.documentElement.style.colorScheme = resolved;
  return resolved;
}

export function useStoredTheme() {
  const [theme, setThemeState] = useState(() => {
    try { const value = localStorage.getItem('totply.theme'); return THEME_VALUES.includes(value) ? value : 'system'; } catch { return 'system'; }
  });
  const setTheme = (value) => {
    if (!THEME_VALUES.includes(value)) return;
    setThemeState(value);
    try { localStorage.setItem('totply.theme', value); } catch { /* UI preference only. */ }
  };
  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, [theme]);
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
  return <div className="form-field"><label htmlFor={id}>{label}</label><div className="password-wrap"><input id={id} name={id} type={show ? 'text' : 'password'} autoFocus={autoFocus} autoComplete={autoComplete} spellCheck="false" autoCapitalize="none" value={value} placeholder={placeholder} onChange={(event) => { onChange(event.target.value); if (onStrength) setStrengthLevel(onStrength, event.target.value); }} {...rest} /><button type="button" className="password-eye" aria-label={show ? 'Hide entered text' : 'Show entered text'} title={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)}><Icon name={show ? 'eyeOff' : 'eye'} size={16} /></button></div>{hint}</div>;
}

function setStrengthLevel(onStrength, value) { onStrength(estimatePassphrase(value)); }

export function PasscodeMeter({ strength, passcode }) {
  return <div className={`strength strength-${strength.score}`} aria-live="polite"><div className="strength-bars" aria-hidden="true">{[1, 2, 3, 4].map((n) => <i key={n} className={n <= strength.score ? 'on' : ''} />)}</div><span>{passcode ? strength.label : 'Aim for a long, unique passphrase.'}</span>{passcode ? <small>{passcode.length} chars</small> : null}</div>;
}
