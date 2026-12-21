import { api } from './browser.js';

// Silent production diagnostics. Plain-text (logs.txt style) entries are kept in local
// storage and written only when an actual error occurs. Success paths log nothing.
const LOG_KEY = 'totply.logs';
const MAX_CHARS = 16000;
const MAX_ENTRIES = 20;

function safeContext(context) {
  if (!context || typeof context !== 'object') return null;
  const safe = {};
  for (const key of ['type', 'code', 'frameId', 'url', 'scope']) {
    const value = context[key];
    if (value == null) continue;
    if (typeof value === 'string') {
      if (key === 'url') {
        // Keep origin and path only so query tokens or fragments never reach the diagnostic log.
        try { const parsed = new URL(value); safe.url = `${parsed.origin}${parsed.pathname}`.slice(0, 200); } catch { safe.url = value.slice(0, 200); }
      } else safe[key] = value.slice(0, 200);
    }
    else if (typeof value === 'number' || typeof value === 'boolean') safe[key] = value;
  }
  return Object.keys(safe).length ? safe : null;
}

function formatEntry(scope, error, context) {
  const at = new Date().toISOString();
  const code = error?.code ?? error?.name ?? null;
  const message = String(error?.message ?? error ?? 'Unknown error').slice(0, 400);
  const safe = safeContext(context);
  const lines = [`[${at}] ${String(scope).slice(0, 40)}${code ? ` (${code})` : ''}${safe?.type ? ` type=${safe.type}` : ''}`, message];
  if (safe) lines.push(`context: ${JSON.stringify(safe)}`);
  try {
    const version = api.runtime?.getManifest?.().version;
    const agent = globalThis.navigator?.userAgent;
    if (version || agent) lines.push(`env: ${[version ? `v${version}` : null, agent ? String(agent).slice(0, 200) : null].filter(Boolean).join(' · ')}`);
  } catch { /* Environment details are best effort. */ }
  const stack = typeof error?.stack === 'string'
    ? error.stack.split('\n').map((line) => line.trim()).filter((line) => line && line !== message && !/^Error(\b|:)/.test(line)).slice(0, 12)
    : [];
  if (stack.length) lines.push('trace:', ...stack);
  return `${lines.join('\n')}\n\n`;
}

export async function logError(scope, error, context = {}) {
  try {
    const entry = formatEntry(scope, error, context).trimEnd();
    const saved = (await api.storage.local.get(LOG_KEY))[LOG_KEY];
    const entries = (typeof saved === 'string' ? saved : '').split('\n\n').map((item) => item.trimEnd()).filter(Boolean);
    entries.push(entry);
    // Truncate oldest entries first, keeping whole newest entries only.
    while (entries.length > MAX_ENTRIES || entries.join('\n\n').length > MAX_CHARS) entries.shift();
    await api.storage.local.set({ [LOG_KEY]: `${entries.join('\n\n')}\n\n` });
  } catch { /* Diagnostics must never affect the request path. */ }
}

export async function readErrorLogText() {
  try {
    const saved = (await api.storage.local.get(LOG_KEY))[LOG_KEY];
    return typeof saved === 'string' ? saved : '';
  } catch { return ''; }
}

export async function clearErrorLog() {
  try { await api.storage.local.remove(LOG_KEY); } catch { /* Best effort. */ }
}
