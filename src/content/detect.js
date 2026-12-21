/** Pure classification and field matching helpers, bundled into the isolated content script. */
const SETUP_LABEL = /\b(?:set\s*up|configure|add\s+(?:a\s+)?(?:new\s+)?(?:authenticator|factor|device|login)|enable\s+(?:two[- ]?(?:step|factor)|multi[- ]?factor|2fa|mfa|totp)|authenticator\s+(?:app|application|device)|scan\s+(?:this\s+)?(?:qr|the\s+code)|manual\s+(?:entry|setup)|can['’]?t\s+scan|enter\s+(?:this|the|a)\s+(?:setup|secret|manual)\s+key|recovery\s+codes|backup\s+codes)\b/i;
const VERIFY_LABEL = /\b(?:verification\s+code|authentication\s+code|authenticator\s+code|security\s+code|one[- ]?time\s+(?:password|code)|passcode|login\s+code|sign[- ]?in\s+code|2fa\s+code|mfa\s+code|totp\s+code|otp\s+code|enter\s+(?:the\s+)?(?:six|6|eight|8)[- ]digit\s+code|enter\s+(?:your\s+)?code|6[- ]digit\s+code|8[- ]digit\s+code)\b/gi;
const GUARD_LABEL = /\b(?:password|passphrase|account\s+pin|send\s+(?:this\s+)?(?:code|passcode)|invite\s+code|coupon|promo(?:tional)?|backup\s+(?:codes?|secrets?)|recovery\s+(?:codes?|keys?)|gift\s+card|message\s+authentication|mac\s+code|email\s+verification)\b/i;
const SETUP_CONTACT = /(?:["'>\s](?:id|name)\s*=\s*["']?)?(?:otp[_-]?(?:setup|secret|key)|totp[_-]?(?:setup|secret|key)|2fa[_-]?(?:setup|secret|key)|authenticator[_-]?(?:setup|secret|key)|manual[_-]?(?:entry|setup|key))\b/i;
const SECRET_VALUE = /^(?:[A-Z2-7]{4,8}(?:[\s-][A-Z2-7]{4,8}){2,}|[A-Z2-7]{16,})$/;
const CODE_VALUE = /^\s*(?:[\d\s-]{6,20}|\d{3}\s+\d{3})\s*$/;
const OTP_AUTOCOMPLETE = /(?:^|\s)(?:one-time-code|otp)(?:\s|$)/i;
const OTP_NAME = /(?:^|[\s_.-])(?:otp|totp|mfa|2fa|two[_-]?factor|auth(?:entication|enticator)?[_-]?(?:code|otp|pin|token)?|verif(?:ication|y)[_-]?code|login[_-]?code|security[_-]?code|one[_-]?time[_-]?(?:code|password|passcode)|passcode|token)(?:$|[\s_.-])/i;
const GUARD_NAME = /(?:password|passwd|pwd|passphrase|search|query|promo|coupon|gift|invite|captcha|send|message|sms|email|phone|username|user[_-]?name|full[_-]?name|first[_-]?name|last[_-]?name)/i;
const SUBMIT = /^(?:\s*(?:verify|confirm|continue|log\s*in|sign\s*in|submit|next|validate|done|activate|unlock|send\s*code|finish|reset\s*password|save)\b)/i;
const BUILTIN_IGNORE = new Set(['totply-code-card', 'totply-fill-card']);

export function isVisible(element) {
  if (!element?.isConnected) return false;
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.pointerEvents === 'none') return false;
  if (Number(style.opacity) === 0) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  const x = Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1);
  const y = Math.min(Math.max(rect.top + rect.height / 2, 0), innerHeight - 1);
  return element.contains(document.elementFromPoint(x, y)) || rect.bottom < 0 || rect.top > innerHeight || hasVisibleAncestor(element);
}

function hasVisibleAncestor(element) {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
  }
  return false;
}

export function accessibleText(element) {
  const escaped = (value) => value?.replaceAll('"', '\\"') ?? '';
  const labelledBy = element.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ') ?? '';
  return [element.getAttribute('aria-label'), labelledBy, element.closest('label')?.textContent, element.id ? document.querySelector(`label[for="${escaped(element.id)}"]`)?.textContent : '', element.getAttribute('placeholder'), element.getAttribute('title')].filter(Boolean).join(' ').normalize('NFC').slice(0, 1800);
}

/**
 * Classify a page for setup/verify context using visible text only.
 * Authentication pages are not setup pages merely because they mention "authenticator app".
 */
export function inspectPage(doc = document) {
  const clean = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
  const title = clean(doc.title).slice(0, 220);
  const headings = [...doc.querySelectorAll('h1, h2, h3, [role="heading"], legend')].slice(0, 65)
    .map((node) => ({ text: clean(node.textContent).slice(0, 360), element: node })).filter((item) => item.text);
  const visibleHeads = headings.filter((item) => { try { return isVisible(item.element); } catch { return false; } });
  const blocks = [...doc.querySelectorAll('main, article, [role="main"], [role="dialog"], form, section')].filter((node) => !node.closest('nav, footer')).slice(0, 90);
  let setupContext = false;
  let verifyContext = false;
  const contextSources = new Set();
  for (const item of visibleHeads) {
    if (SETUP_LABEL.test(item.text) || SETUP_LABEL.test(title)) { setupContext = true; contextSources.add(item.element); }
    if (VERIFY_LABEL.test(item.text)) { VERIFY_LABEL.lastIndex = 0; if (!GUARD_LABEL.test(item.text)) { verifyContext = true; contextSources.add(item.element); } }
    VERIFY_LABEL.lastIndex = 0;
  }
  for (const block of blocks.slice(0, 45)) {
    // innerText avoids script/template content; cap cost on very large pages.
    const text = clean(block.innerText).slice(0, 3500);
    if (!text || text.length > 2900 && !SETUP_LABEL.test(text) && !VERIFY_LABEL.test(text)) continue;
    if (SETUP_LABEL.test(text)) { setupContext = true; contextSources.add(block); }
    if (VERIFY_LABEL.test(text) && !GUARD_LABEL.test(text) && text.length < 2000) { verifyContext = true; contextSources.add(block); }
    VERIFY_LABEL.lastIndex = 0;
  }
  if (SETUP_LABEL.test(title)) { setupContext = true; }
  if (VERIFY_LABEL.test(title) && !GUARD_LABEL.test(title)) { verifyContext = true; }
  VERIFY_LABEL.lastIndex = 0;
  return { title, setupContext, verifyContext, contextSources };
}

/** Find a manual Base32 secret only in an explicitly setup-labelled field. Never labels/passwords/hidden scratch. */
export function extractManualSecret(doc = document, context = inspectPage(doc)) {
  if (!context.setupContext) return null;
  const inputs = [...doc.querySelectorAll('input')].filter((node) => !node.disabled && !node.readOnly);
  for (const input of inputs) {
    if (input.type === 'hidden' || input.type === 'password' || input.type === 'email' || input.type === 'search' || input.type === 'checkbox') continue;
    const name = `${input.name} ${input.id} ${input.getAttribute('data-testid') ?? ''} ${input.getAttribute('data-testid') ?? ''} ${input.getAttribute('autocomplete') ?? ''}`;
    const label = accessibleText(input);
    if (!SETUP_CONTACT.test(name) && !/setup\s+(?:key|secret)|manual\s+(?:entry|setup|key)|authenticator\s+secret/i.test(label)) continue;
    const value = input.value?.trim() ?? '';
    if (!SECRET_VALUE.test(value)) continue;
    if (value.length > 256 || !isVisible(input)) continue;
    // A setup token must be associated with a visible setup section, not an unrelated account setting.
    if (!context.contextSources.size && !SETUP_CONTACT.test(name)) continue;
    return { value: value.replace(/[\s-]+/g, '').toUpperCase(), element: input };
  }
  return null;
}

function visibleNearbyText(element, maxLevels = 4) {
  let node = element;
  for (let level = 0; level < maxLevels && node; level++, node = node.parentElement) {
    if (node === document.body || node === document.documentElement) return '';
    const text = (node.innerText ?? node.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 2200);
    if (text) {
      // Avoid pulling in a footer involving terms like "recovery codes" from an unrelated page section.
      return text;
    }
  }
  return '';
}

function fieldScore(input, context) {
  const autocomplete = input.getAttribute('autocomplete') ?? '';
  const name = `${input.name ?? ''} ${input.id ?? ''} ${input.getAttribute('placeholder') ?? ''} ${input.getAttribute('aria-label') ?? ''} ${input.getAttribute('data-testid') ?? ''}`;
  const label = accessibleText(input);
  const nearby = visibleNearbyText(input);
  const formText = input.form?.innerText?.slice(0, 2200) ?? '';
  if (GUARD_NAME.test(`${input.name ?? ''} ${input.id ?? ''}`) && !OTP_AUTOCOMPLETE.test(autocomplete) && !/otp|code|token/.test(label)) return 0;
  if (GUARD_LABEL.test(label) || (GUARD_LABEL.test(nearby) && !VERIFY_LABEL.test(nearby))) return 0;
  const positive = [];
  let score = 0;
  if (OTP_AUTOCOMPLETE.test(autocomplete)) { score += 75; positive.push('autocomplete'); }
  if (OTP_NAME.test(name)) { score += 36; positive.push('name'); }
  if (/\b(?:verification code|authentication code|authenticator code|security code|one[- ]time (?:password|code)|passcode|login code|sign[- ]in code|2fa code|mfa code|totp code|otp code|six[- ]digit code|6[- ]digit code|enter (?:your )?code|enter the code|8[- ]digit code)\b/i.test(label)) { score += 52; positive.push('label'); }
  if (input.getAttribute('inputmode') === 'numeric') { score += 11; positive.push('numeric'); }
  if (/^(?:text|tel|number)$/.test(input.type)) score += 4;
  const maxLength = input.maxLength;
  if (maxLength >= 6 && maxLength <= 8) { score += 30; positive.push('length'); }
  else if (maxLength > 8 && maxLength <= 16) score += 3;
  if (/\b(?:enter|type)\b.{0,45}\b(?:code|otp|passcode)\b/i.test(nearby)) { score += 36; positive.push('instructions'); }
  if (formText && /\b(?:verification code|authentication code|one[- ]time|enter.{0,25}code)\b/i.test(formText) && !/\b(?:password|passphrase)\b/i.test(formText)) score += 9;
  if (context.setupContext && !context.verifyContext && !OTP_AUTOCOMPLETE.test(autocomplete)) score -= 42;
  if (CONTEXTUAL_SKIP.has(input)) return 0;
  if (input.type === 'password' || input.type === 'email' || input.type === 'search' || input.type === 'hidden' || input.type === 'checkbox' || input.type === 'radio' || input.type === 'file' || input.type === 'telephone') return 0;
  if (input.readOnly || input.disabled || input.getAttribute('aria-disabled') === 'true') return 0;
  return score;
}

const CONTEXTUAL_SKIP = new WeakSet();

function visibleInputs(doc) {
  return [...doc.querySelectorAll('input')].filter((input) => !BUILTIN_IGNORE.has(input.id) && !input.getRootNode?.()?.host?.matches?.('[id^="totply-"]')).slice(0, 160);
}

/**
 * Detect either a single OTP input or a complete, consecutive series of equal-length
 * single-character inputs. Browser credential-manager one-time-code fields win.
 */
export function findOtpTargets(doc = document, context = inspectPage(doc), { includeManualCode = false } = {}) {
  const inputs = visibleInputs(doc).filter((input) => isVisible(input) && !input.closest('[aria-hidden="true"]'));
  // Automated password managers are a stronger signal than any generic OTP name.
  const automatic = inputs.filter((input) => OTP_AUTOCOMPLETE.test(input.getAttribute('autocomplete') ?? '') && /^\d*$/.test(input.getAttribute('pattern') ?? '') || OTP_AUTOCOMPLETE.test(input.getAttribute('autocomplete') ?? '') && ['text', 'tel', 'number', ''].includes(input.type));
  const scored = inputs.map((input) => ({ input, score: fieldScore(input, context) })).filter((item) => item.score >= 56);
  scored.sort((a, b) => b.score - a.score);
  if (automatic.length > 1 && automatic.length <= 8) {
    const split = automatic.every((input) => input.maxLength === 1 || input.getAttribute('aria-label')?.match(/^\s*(?:digit|character|code digit)?\s*[1-8]\s*(?:of\s*[68])?/i));
    if (split) return { kind: 'split', inputs: automatic.slice(0, 8) };
  }
  let best = scored[0];
  if (!best) {
    for (const input of automatic) { const s = fieldScore(input, context); if (s > 0) { best = { input, score: s + 100 }; break; } }
  }
  if (!best && includeManualCode && context.verifyContext) {
    for (const input of inputs) {
      if (!['text', 'tel', 'number', 'password', ''].includes(input.type) && input.type !== undefined) continue;
      if (input.maxLength < 6 || input.maxLength > 8 || !/^\d*[\s-]*\d*$/.test(input.value ?? '')) continue;
      const s = fieldScore(input, context);
      if (s > 0 && input.type !== 'password') { best = { input, score: s + 56 }; break; }
    }
  }
  if (!best) return null;
  // Split fields can be six separate inputs with maxLength=1, sometimes lacking autocomplete=one-time-code.
  if (best.input.maxLength === 1) {
    const group = sameSplitGroup(best.input, inputs);
    if (group.length >= 4 && group.length <= 8) {
      const bypass = group.every((input) => OTP_AUTOCOMPLETE.test(input.getAttribute('autocomplete') ?? ''));
      if (bypass || context.verifyContext || /\b(?:code|otp|passcode|pin|digit|security)\b/i.test(accessibleText(best.input))) {
        return { kind: 'split', inputs: group };
      }
    }
    return null;
  }
  return { kind: 'single', input: best.input, inputs: [best.input] };
}

function sameSplitGroup(first, inputs) {
  // Verify DOM order, identical signature and adjacent layout (not same-named fields in another form).
  const all = [...first.form?.elements ?? []].filter((node) => node instanceof HTMLInputElement);
  const groups = new Map();
  for (const input of inputs) {
    if (!all.includes(input) && first.form) continue;
    if (input.maxLength !== 1 || !['text', 'tel', 'number', 'password'].includes(input.type)) continue;
    const key = `${input.parentElement?.className ?? ''}|${input.autocomplete}|${/maxlength=["']?1["']?/i.test(input.outerHTML)}|${input.parentElement?.getBoundingClientRect().top ?? 0}`;
    const group = groups.get(key) ?? [];
    group.push(input);
    groups.set(key, group);
  }
  return [...groups.values()].find((group) => group.includes(first) && group.length >= 4 && group.length <= 8 && group.every((node, i) => i === 0 || (group[i - 1].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)) ?? [];
}

export function shouldIgnoreEditable(target) {
  return !target || target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || Boolean(target.closest?.('input, textarea, select, [contenteditable="true"]'));
}

/** Some split-code widgets use text inputs without a maxLength. Require an explicit code-label context. */
export function findSplitWithoutMaxLength(doc = document, context = inspectPage(doc)) {
  if (!context.verifyContext) return null;
  const inputs = visibleInputs(doc).filter((input) => isVisible(input) && ['text', 'tel'].includes(input.type) && input.maxLength <= 1 && (!input.value || /^\d?$/.test(input.value)) && !GUARD_NAME.test(`${input.name} ${input.id}`));
  const groups = new Map();
  for (const input of inputs) {
    const fieldset = input.closest('fieldset');
    const parent = input.parentElement;
    if (!parent || (!fieldset && !parent.classList?.length)) continue;
    const host = fieldset ?? parent;
    const group = groups.get(host) ?? [];
    group.push(input);
    groups.set(host, group);
  }
  for (const [container, group] of groups) {
    if (group.length < 6 || group.length > 8) continue;
    const siblings = [...container.children];
    if (!group.every((input) => siblings.includes(input))) continue;
    const labelText = [container.textContent, container.id ? doc.querySelector(`label[for="${CSS.escape(container.id)}"]`)?.textContent : '', container.querySelector('legend')?.textContent].filter(Boolean).join(' ');
    if (!/\b(?:code|otp|passcode|pin|digit|verification)\b/i.test(labelText)) continue;
    return { kind: 'split', inputs: group };
  }
  return null;
}

export function isSafeExternalUrl(raw, currentHref) {
  try {
    const url = new URL(raw, currentHref);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname === new URL(currentHref).hostname;
  } catch { return false; }
}

export { SETUP_LABEL, VERIFY_LABEL, GUARD_LABEL, OTP_AUTOCOMPLETE, CODE_VALUE, SUBMIT, SECRET_VALUE };
