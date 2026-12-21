/**
 * Manual demo site for trying TOTPly in a real browser like a normal website.
 *
 *   bun run demo:site            (or: node scripts/serve-demo-site.mjs --port 4173)
 *
 * Loopback HTTP is treated as a secure context by the extension, so
 * http://localhost:4173 can be used for enrollment, sign-in verification,
 * split code boxes, trusted-site autofill and safe-field checks.
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { expectedTotp, testQrPng } from './serve-test-site.mjs';

const DEMO = Object.freeze({
  issuer: 'Meridian',
  account: 'alex@example.test',
  password: 'demo-passphrase-1234',
  secret: 'JBSWY3DPEHPK3PXP',
  digits: 6,
  period: 30,
  algorithm: 'sha1',
});

function parseArgs(argv) {
  const args = { port: Number(process.env.PORT) || 4173 };
  for (let index = 2; index < argv.length; index++) {
    if ((argv[index] === '--port' || argv[index] === '-p') && argv[index + 1]) args.port = Number(argv[index + 1]);
  }
  return args;
}

const sessions = new Map();
const candidateCodes = (at = Date.now()) => new Set([
  expectedTotp(DEMO.secret, at - DEMO.period * 1000, DEMO.algorithm, DEMO.digits, DEMO.period),
  expectedTotp(DEMO.secret, at, DEMO.algorithm, DEMO.digits, DEMO.period),
  expectedTotp(DEMO.secret, at + DEMO.period * 1000, DEMO.algorithm, DEMO.digits, DEMO.period),
]);
const cleanCode = (value) => String(value ?? '').replace(/\D/g, '');

function cookies(request) {
  return Object.fromEntries(String(request.headers.cookie ?? '').split(';').map((pair) => pair.trim().split('=')).filter(([key]) => key));
}
function currentSession(request) {
  const id = cookies(request).meridian_session;
  return id ? sessions.get(id) ?? null : null;
}

function layout({ title, step = '', heading, intro = '', body, head = '', wide = false }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Meridian</title>
<style>
:root { color-scheme: light; --ink:#172d25; --muted:#5d7368; --line:#dbe4d8; --paper:#fffefb; --bg:#f2f4f0; --primary:#235341; --accent:#916334; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--ink); font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
a { color: var(--primary); }
.site-header { display: flex; align-items: center; justify-content: space-between; gap: 18px; max-width: 1040px; margin: 0 auto; padding: 22px 28px; }
.brand { font-size: 22px; font-weight: 800; letter-spacing: -.04em; text-decoration: none; color: var(--ink); }
.brand i { font-style: normal; color: var(--accent); font-weight: 650; }
.site-nav { display: flex; flex-wrap: wrap; gap: 4px; }
.site-nav a { text-decoration: none; color: var(--muted); font-size: 13px; font-weight: 620; padding: 6px 10px; border-radius: 8px; }
.site-nav a:hover, .site-nav a[aria-current="page"] { background: #e7efe6; color: var(--primary); }
main { max-width: ${wide ? '1040px' : '820px'}; margin: 14px auto 46px; padding: 0 28px; }
.sheet { background: var(--paper); border: 1px solid var(--line); border-radius: 18px; padding: 34px 38px; box-shadow: 0 18px 40px -30px #254837; }
.step { font-size: 11px; font-weight: 760; letter-spacing: .11em; text-transform: uppercase; color: #2d6552; margin-bottom: 10px; }
h1 { font-size: 29px; line-height: 1.24; letter-spacing: -.035em; font-weight: 760; margin: 0 0 12px; }
h2 { font-size: 17px; margin: 0 0 8px; }
p { color: var(--muted); max-width: 640px; }
label { display: block; font-weight: 680; font-size: 14px; margin: 20px 0 7px; }
input { display: block; height: 46px; padding: 10px 13px; border: 1px solid #aabbb2; border-radius: 9px; font: inherit; background: #fff; color: #152b23; width: 100%; }
input:focus { outline: 2px solid #2a6b55; outline-offset: 2px; border-color: #2a6b55; }
.otp { width: 228px; letter-spacing: .28em; font: 550 24px ui-monospace, monospace; height: 54px; }
.split { display: flex; gap: 9px; }
.split input { width: 46px; text-align: center; height: 54px; font: 550 24px ui-monospace, monospace; padding: 8px; }
.submit { margin-top: 23px; border: 0; border-radius: 9px; padding: 12px 22px; background: var(--primary); color: #fffefb; font: 650 14px system-ui; cursor: pointer; }
.submit:hover { background: #1a4435; }
.setup { display: flex; align-items: flex-start; gap: 36px; margin-top: 24px; }
.setup img { width: 222px; height: 222px; border: 1px solid var(--line); border-radius: 14px; padding: 8px; background: #fff; }
.manual { min-width: 0; padding-top: 6px; }
.manual code { display: inline-block; background: #edf3eb; border: 1px solid #d9e3d7; border-radius: 8px; font: 550 18px ui-monospace, monospace; letter-spacing: .06em; padding: 10px 13px; color: #244c3e; }
.manual h2 { font-size: 16px; }
.note, .foot { font-size: 13px; line-height: 1.7; }
.alert { border: 1px solid #e2b5ae; background: #fcece7; color: #8c332c; border-radius: 10px; padding: 10px 13px; margin: 14px 0; font-size: 13px; }
.ok { border: 1px solid #b8d8c0; background: #e9f4eb; color: #235341; border-radius: 10px; padding: 10px 13px; margin: 14px 0; font-size: 13px; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-top: 22px; }
.card { display: block; text-decoration: none; color: inherit; border: 1px solid var(--line); border-radius: 13px; padding: 17px 18px; background: var(--paper); }
.card:hover { border-color: #b7c9bd; }
.card strong { display: block; margin-bottom: 4px; }
.card span { color: var(--muted); font-size: 13px; line-height: 1.6; }
.facts { display: grid; gap: 8px; margin: 16px 0 0; padding: 0; list-style: none; }
.facts li { background: #f4f7f2; border: 1px solid var(--line); border-radius: 9px; padding: 9px 12px; font-size: 13px; }
.badge { display: inline-block; border-radius: 7px; background: #e8f1e8; color: #295b48; font-size: 11px; padding: 3px 8px; margin-bottom: 14px; }
.kbd { font: 550 12px ui-monospace, monospace; background: #edf3eb; border: 1px solid var(--line); border-radius: 5px; padding: 2px 6px; }
.site-footer { max-width: 1040px; margin: 0 auto; padding: 0 28px 34px; color: var(--muted); font-size: 12px; }
@media (max-width: 680px) { .site-header { flex-direction: column; align-items: flex-start; } .setup { flex-direction: column; gap: 18px; } .sheet { padding: 26px 22px; } }
</style>
</head>
<body>
<header class="site-header">
  <a class="brand" href="/">meridian <i>workspace</i></a>
  <nav class="site-nav" aria-label="Main">
    <a href="/signup">Create account</a>
    <a href="/login">Sign in</a>
    <a href="/verify/split">Split code</a>
    <a href="/safety">Safety check</a>
    <a href="/help">TOTPly help</a>
  </nav>
</header>
<main><section class="sheet">${step ? `<div class="step">${step}</div>` : ''}<h1>${heading}</h1>${intro ? `<p>${intro}</p>` : ''}${body}</section></main>
<footer class="site-footer">Meridian is a local demo site for testing TOTPly. No real accounts, no network requests, no tracking. Demo account: ${DEMO.account}.</footer>
${head}
</body>
</html>`;
}

function pageHeadings(request, path) {
  return `${layout({ title: 'Meridian', heading: 'Welcome back to Meridian', intro: 'Sign in, enroll an authenticator app, and try TOTPly on a realistic local workspace. Everything stays on this computer.', wide: true, body: `
    <div class="cards">
      <a class="card" href="/signup"><strong>Create account</strong><span>Password step, then authenticator enrollment with a QR code and manual setup key.</span></a>
      <a class="card" href="/login"><strong>Sign in with 2FA</strong><span>Password step followed by an authentication code screen.</span></a>
      <a class="card" href="/verify/split"><strong>Split code boxes</strong><span>Six individual digit inputs, like many real banks and workplaces.</span></a>
      <a class="card" href="/safety"><strong>Safety check</strong><span>Password, account PIN, email code and recovery code fields that TOTPly must leave alone.</span></a>
      <a class="card" href="/help"><strong>How to test with TOTPly</strong><span>Install, enable detection, add this site, and test autofill or trusted sites.</span></a>
    </div>
    ${currentSession(request) ? '<div class="ok" style="margin-top:22px">You are signed in as ' + currentSession(request).email + '. <a href="/dashboard">Open dashboard</a></div>' : ''}
  ` })}`;
}

function enrollmentPage(email = DEMO.account) {
  const query = new URLSearchParams({ issuer: DEMO.issuer, account: email, secret: DEMO.secret });
  const spaced = DEMO.secret.match(/.{1,4}/g).join(' ');
  return layout({
    title: 'Set up two-factor authentication',
    step: 'Account security · Authenticator setup',
    heading: 'Set up two-factor authentication',
    intro: 'Protect your workspace with an authenticator app. Scan the QR code or add the setup key manually.',
    body: `<div class="setup">
      <img id="qr" src="/qr.png?${query}" width="222" height="222" alt="Authenticator setup QR code">
      <div class="manual">
        <h2>Can't scan the QR code?</h2>
        <p>Enter this setup key into your authenticator.</p>
        <code id="setup-key">${spaced}</code>
        <p class="note">Or <button type="button" id="reveal" style="border:0;background:none;padding:0;color:#28614e;text-decoration:underline;font:inherit;cursor:pointer">enter a setup key manually</button>.</p>
        <div id="manual-slot"></div>
      </div>
    </div>
    <a class="submit" style="display:inline-block;text-decoration:none" href="/verify?next=setup">Continue setup</a>
    <p class="note">The authenticator code is requested on the next screen. TOTPly can recognize this page and offer to save the account after you approve the review.</p>`,
    head: `<script defer>
      const reveal = document.getElementById('reveal');
      reveal.addEventListener('click', () => {
        if (document.getElementById('manual-secret')) return;
        const label = document.createElement('label'); label.htmlFor = 'manual-secret'; label.textContent = 'Setup key';
        const input = document.createElement('input'); input.id = 'manual-secret'; input.name = 'otp_setup_secret'; input.value = ${JSON.stringify(DEMO.secret)};
        input.style.cssText = 'margin-top:9px;font:500 17px ui-monospace,monospace;letter-spacing:.06em';
        document.getElementById('manual-slot').append(label, input);
      });
    </script>`,
  });
}

function verifyForm({ mode = 'single', error = '', next = '' } = {}) {
  const hidden = next ? `<input type="hidden" name="next" value="${next}">` : '';
  const alert = error ? `<div class="alert" role="alert">${error}</div>` : '';
  if (mode === 'split') {
    return layout({
      title: 'Confirm your sign-in',
      step: 'Sign in · Verification required',
      heading: 'Confirm your sign-in',
      intro: 'Enter the 6-digit verification code from your authenticator app.',
      body: `<div class="step">Sign in · Verification required</div>${alert}<form id="verify" method="post" action="/verify/split"><fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:690;font-size:14px;padding:0;margin-top:19px">Security verification</legend><div class="split" aria-label="Security verification">${Array.from({ length: 6 }, (_, index) => `<input aria-label="Code digit ${index + 1}" name="digit${index}" type="text" inputmode="numeric" maxlength="1" autocomplete="one-time-code">`).join('')}</div></fieldset><button type="submit" class="submit">Verify</button></form>`,
      head: `<script defer>
        const boxes = [...document.querySelectorAll('.split input')];
        boxes.forEach((box, index) => {
          box.addEventListener('input', () => { box.value = box.value.replace(/\\D/g, '').slice(0, 1); if (box.value && index + 1 < boxes.length) boxes[index + 1].focus(); });
          box.addEventListener('keydown', (event) => { if (event.key === 'Backspace' && !box.value && index > 0) boxes[index - 1].focus(); });
        });
      </script>`,
    });
  }
  return layout({
    title: 'Two-factor authentication',
    step: 'Sign in · Verification required',
    heading: 'Two-factor authentication',
    intro: 'Enter the 6-digit verification code from your authenticator app.',
    body: `${alert}<form id="verify" method="post" action="/verify">${hidden}<label for="otp">Authentication code</label><input id="otp" name="otp" class="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000"><button type="submit" class="submit">Verify</button></form>
    <p class="note">Open TOTPly from the toolbar. If this site has one linked account and you allow filling, the extension can fill the code after your approval. It never submits the form.</p>`,
  });
}

function signedInPage(session) {
  return layout({
    title: 'Dashboard',
    step: 'Workspace secured',
    heading: `Signed in, ${session.email.split('@')[0]}.`,
    intro: 'The authentication code was verified by the local demo server. The same code is generated by TOTPly from your saved account.',
    body: `<ul class="facts"><li>Signed in as <strong>${session.email}</strong></li><li>Authenticator: ${DEMO.issuer} · ${DEMO.digits} digits · ${DEMO.period}s period</li><li>Server-side validation accepted the current, previous or next code window.</li></ul><p style="margin-top:20px"><a href="/verify">Test another code</a> · <a href="/logout">Sign out</a></p>`,
  });
}

function safetyPage() {
  return layout({
    title: 'Safety check',
    step: 'Account settings · Two-factor authentication',
    heading: 'Sensitive fields TOTPly must leave alone',
    intro: 'This page contains a real verification heading but these fields are passwords, account PINs, email codes, recovery codes or search boxes. TOTPly should never autofill them.',
    body: `<form id="verify" method="post" action="/safety">
      <div class="alert">None of these fields match an authenticator verification prompt. If TOTPly fills any of them, something is wrong.</div>
      <label for="email">Email address</label>
      <input id="email" name="email" type="email" autocomplete="email" value="${DEMO.account}">
      <label for="current-password">Current password</label>
      <input id="current-password" type="password" name="password" autocomplete="current-password">
      <label for="account-pin">Account PIN</label>
      <input id="account-pin" name="account_pin" type="password" inputmode="numeric" maxlength="6">
      <label for="email-code">Email verification code</label>
      <input id="email-code" name="email_code" type="text" inputmode="numeric" maxlength="6">
      <label for="recovery-code">Recovery code</label>
      <input id="recovery-code" name="recovery_code" type="text">
      <label for="search">Search workspace</label>
      <input id="search" name="search" type="search" value="authenticator code">
      <button type="submit" class="submit">Save settings</button>
    </form>
    <p class="note">TOTPly only offers to fill a field that is clearly a one-time verification code. A saved account linked to this site will not override these guardrails.</p>`,
  });
}

function helpPage(port) {
  const site = `localhost:${port}`;
  return layout({
    title: 'TOTPly help',
    step: 'Local demo guide',
    heading: 'Try TOTPly like a normal site',
    intro: 'This server runs only on localhost. Loopback HTTP is treated as secure for extension testing, so every flow below works without HTTPS.',
    wide: true,
    body: `<div class="cards">
      <div class="card"><strong>1. Load the extension</strong><span>Build and load <code>dist/chrome</code> in Chrome or <code>totply-firefox.zip</code> / <code>dist/firefox</code> in Firefox. Create your vault, then open Settings → Detection &amp; autofill and turn detection on. Accept the browser permission prompt.</span></div>
      <div class="card"><strong>2. Add the demo account</strong><span>Open <a href="/signup">Create account</a>. TOTPly should notice the QR code / manual setup key and offer a review prompt. Save it, or add manually with secret <code>${DEMO.secret}</code> and website <code>${site}</code>.</span></div>
      <div class="card"><strong>3. Verify a code</strong><span>Sign out, then use <a href="/login">Sign in</a> or <a href="/verify/split">Split code</a>. Approve the TOTPly prompt and the code fills without submitting. Click the site's own Verify button yourself.</span></div>
      <div class="card"><strong>4. Trusted autofill</strong><span>In Settings → Trusted websites add <code>${site}</code>. Set autofill to Automatic on trusted sites. With exactly one linked account on this site, <a href="/verify">the verification page</a> fills automatically after the delay.</span></div>
      <div class="card"><strong>5. Safety check</strong><span>Open <a href="/safety">Safety check</a>. Passwords, account PINs, email codes, recovery codes and search fields must never be filled, even though the page is about two-factor authentication.</span></div>
      <div class="card"><strong>6. Unlinked site</strong><span>Open <code>http://127.0.0.1:${port}/verify</code>. Ports identify local apps, so 127.0.0.1:${port} is a different site from localhost:${port} and should not auto-fill the linked account.</span></div>
    </div>
    <p class="note" style="margin-top:18px">Demo credentials: ${DEMO.account} / ${DEMO.password} · Setup secret: <code>${DEMO.secret}</code> · Assets: <code>${DEMO.digits}</code> digits, SHA-1, 30 second period. If anything misbehaves, open the extension Options sidebar and download <code>logs.txt</code> (only present after an error).</p>`,
  });
}

function send(response, { status = 200, type = 'text/html; charset=utf-8', body, headers = {} }) {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  response.end(body);
}
function redirect(response, location, headers = {}) {
  response.writeHead(303, { location, 'cache-control': 'no-store', ...headers });
  response.end();
}
async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}
function startSession(response, email) {
  const id = randomUUID();
  sessions.set(id, { email, at: Date.now() });
  return { 'set-cookie': `meridian_session=${id}; Path=/; HttpOnly; SameSite=Lax` };
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const path = url.pathname;
  const started = Date.now();
  response.on('finish', () => {
    const stamp = new Date().toISOString().slice(11, 19);
    console.log(`[${stamp}] ${request.method} ${path}${url.search ? '?' + url.searchParams.toString().replace(/(secret=)[^&]+/i, '$1[hidden]') : ''} -> ${response.statusCode} (${Date.now() - started}ms)`);
  });
  try {
    if (request.method === 'GET' && path === '/') return send(response, { body: pageHeadings(request, path) });
    if (request.method === 'GET' && path === '/signup') {
      return send(response, { body: layout({ title: 'Create account', step: 'Step 1 of 2 · Workspace account', heading: 'Create your workspace', intro: 'Pick an email and password. The next step enrolls an authenticator app for two-factor authentication.', body: `<form method="post" action="/signup"><label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" value="${DEMO.account}" required><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="new-password" value="${DEMO.password}" required><button type="submit" class="submit">Continue to authenticator setup</button></form><p class="note">This password field is not a one-time code. TOTPly should not fill or change it.</p>` }) });
    }
    if (request.method === 'POST' && path === '/signup') {
      const form = await readBody(request);
      return send(response, { body: enrollmentPage(form.get('email') || DEMO.account) });
    }
    if (request.method === 'GET' && path === '/qr.png') {
      const issuer = url.searchParams.get('issuer') || DEMO.issuer;
      const account = url.searchParams.get('account') || DEMO.account;
      const secret = url.searchParams.get('secret') || DEMO.secret;
      const uri = `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DEMO.digits}&period=${DEMO.period}`;
      return send(response, { type: 'image/png', body: Buffer.from(testQrPng(uri).split(',')[1], 'base64') });
    }
    if (request.method === 'GET' && path === '/login') {
      return send(response, { body: layout({ title: 'Sign in', step: 'Sign in · Step 1 of 2', heading: 'Sign in to Meridian', intro: 'Enter your email and password. The next screen asks for an authentication code from your authenticator app.', body: `<form method="post" action="/login"><label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" value="${DEMO.account}"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" value="${DEMO.password}"><button type="submit" class="submit">Continue</button></form>` }) });
    }
    if (request.method === 'POST' && path === '/login') return redirect(response, '/verify');
    if (request.method === 'GET' && path === '/verify') return send(response, { body: verifyForm({ next: url.searchParams.get('next') || '' }) });
    if (request.method === 'POST' && path === '/verify') {
      const form = await readBody(request);
      const code = cleanCode(form.get('otp'));
      const accepted = candidateCodes().has(code);
      console.log(`  verification code received: ${code || '(empty)'} -> ${accepted ? 'ACCEPTED' : 'REJECTED'}`);
      if (accepted) return redirect(response, '/dashboard', startSession(response, DEMO.account));
      return send(response, { status: 422, body: verifyForm({ error: 'That code did not match the demo authenticator. Check the setup key or wait for the next code.' }) });
    }
    if (request.method === 'GET' && path === '/verify/split') return send(response, { body: verifyForm({ mode: 'split' }) });
    if (request.method === 'POST' && path === '/verify/split') {
      const form = await readBody(request);
      const digits = Array.from({ length: 6 }, (_, index) => cleanCode(form.get(`digit${index}`)));
      const code = digits.join('');
      const accepted = candidateCodes().has(code);
      console.log(`  split code boxes received: [${digits.map((digit) => digit || '_').join(' ')}] -> ${accepted ? 'ACCEPTED' : 'REJECTED'}`);
      if (accepted) return redirect(response, '/dashboard', startSession(response, DEMO.account));
      return send(response, { status: 422, body: verifyForm({ mode: 'split', error: 'That code did not match the demo authenticator. Check the six boxes or try the next code.' }) });
    }
    if (request.method === 'GET' && path === '/safety') return send(response, { body: safetyPage() });
    if (request.method === 'GET' && path === '/trusted') {
      return send(response, { body: layout({ title: 'Trusted site test', step: 'Sign in · Verification required', heading: 'Two-factor authentication', intro: 'Use this page to test trusted-site automatic fill, or manage trusted websites from TOTPly settings.', body: `<form id="verify" method="post" action="/verify"><label for="otp">Authentication code</label><input id="otp" name="otp" class="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000"><button type="submit" class="submit">Verify</button></form>` }) });
    }
    if (request.method === 'POST' && path === '/safety') {
      const form = await readBody(request);
      const fields = ['email', 'password', 'account_pin', 'email_code', 'recovery_code', 'search'];
      const received = Object.fromEntries(fields.map((name) => [name, form.get(name) ?? '']));
      console.log('  safety form received:', fields.map((name) => `${name}=${received[name] ? (name === 'password' || name === 'account_pin' ? '[filled:' + received[name].length + ' chars]' : JSON.stringify(received[name])) : '(empty)'}`).join(' '));
      return send(response, { body: layout({ title: 'Safety check received', step: 'Account settings · Safety check', heading: 'What the server received', intro: 'Nothing here should have been filled by TOTPly unless you typed it yourself.', body: `<ul class="facts">${fields.map((name) => `<li><strong>${name}</strong>: ${received[name] ? `<code>${received[name]}</code>` : '<span style="color:var(--muted)">(empty)</span>'}</li>`).join('')}</ul><p style="margin-top:20px"><a href="/safety">Back to safety check</a></p>` }) });
    }
    if (request.method === 'GET' && path === '/dashboard') {
      const session = currentSession(request);
      if (!session) return redirect(response, '/login');
      return send(response, { body: signedInPage(session) });
    }
    if (request.method === 'GET' && path === '/logout') return redirect(response, '/', { 'set-cookie': 'meridian_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' });
    if (request.method === 'GET' && path === '/help') return send(response, { body: helpPage(server.address().port) });
    return send(response, { status: 404, body: layout({ title: 'Not found', heading: 'Page not found', intro: 'That route is not part of the Meridian demo.', body: '<p><a href="/">Back to home</a></p>' }) });
  } catch (problem) {
    return send(response, { status: 500, body: layout({ title: 'Server error', heading: 'Demo server error', intro: 'The local demo server failed to handle this request.', body: `<pre>${String(problem.message || problem)}</pre>` }) });
  }
});

const { port } = parseArgs(process.argv);
server.listen(port, '127.0.0.1', () => {
  const base = `http://localhost:${port}`;
  console.log(`\nMeridian demo site running at ${base}\n`);
  console.log(`  Home:            ${base}/`);
  console.log(`  Create account:  ${base}/signup   (enrollment QR + setup key)`);
  console.log(`  Sign in:         ${base}/login    (password then verification code)`);
  console.log(`  Split code:      ${base}/verify/split`);
  console.log(`  Safety check:    ${base}/safety`);
  console.log(`  TOTPly guide:    ${base}/help\n`);
  console.log(`  Demo account:    ${DEMO.account} / ${DEMO.password}`);
  console.log(`  Demo TOTP:       ${DEMO.secret} (SHA-1, 6 digits, 30s)`);
  console.log(`  Trusted site:    localhost:${port}\n`);
  console.log('Press Ctrl+C to stop.\n');
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try --port 4174.` : error);
  process.exit(1);
});
process.on('SIGINT', () => server.close(() => process.exit(0)));
