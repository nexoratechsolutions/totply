/** A deterministic local website used to verify TOTPly with a real browser. */
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import jsQR from 'jsqr';

export const TEST_SECRETS = {
  sha1: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  sha256: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
};

export function qrMatrix(uri) {
  // Test fixture encoder only. Uses qrcode-generator independently of our scan/export implementation.
  const output = Bun.spawnSync([process.execPath, '-e', `const qrcode=require('qrcode-generator');const q=qrcode(0,'M');q.addData(${JSON.stringify(uri)});q.make();const rows=[];for(let r=0;r<q.getModuleCount();r++){let row='';for(let c=0;c<q.getModuleCount();c++)row+=q.isDark(r,c)?'1':'0';rows.push(row)}process.stdout.write(JSON.stringify(rows));`], { cwd: process.cwd() });
  if (output.exitCode !== 0) throw new Error('Test QR generator failed');
  return JSON.parse(output.stdout.toString());
}

export function testQrPng(uri) {
  const output = Bun.spawnSync([process.execPath, '-e', `const qrcode=require('qrcode-generator');const q=qrcode(0,'M');q.addData(${JSON.stringify(uri)});q.make();process.stdout.write(q.createDataURL(8,0));`], { cwd: process.cwd() });
  if (output.exitCode !== 0) throw new Error('Test QR generator failed');
  return output.stdout.toString();
}

export function expectedTotp(key, at = Date.now(), algorithm = 'sha1', digits = 6, period = 30) {
  key = key.replace(/=+$/, '') + '='.repeat((8 - key.replace(/=+$/, '').length % 8) % 8);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let buffer = 0, bits = 0; const bytes = [];
  for (const char of key) { buffer = (buffer << 5) | alphabet.indexOf(char); bits += 5; if (bits >= 8) { bits -= 8; bytes.push((buffer >>> bits) & 255); buffer &= (1 << bits) - 1; } }
  const counter = BigInt(Math.floor(at / (period * 1000)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(counter);
  const hash = createHmac(algorithm, Buffer.from(bytes)).update(msg).digest();
  const index = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(index) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

const page = (title, body, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2f4f0;color:#172d25;font:15px/1.6 system-ui;min-height:100vh}main{max-width:940px;margin:44px auto;padding:0 28px}.nav{display:flex;align-items:center;justify-content:space-between;margin-bottom:31px}.brand{font-weight:780;font-size:23px;letter-spacing:-.04em}.brand i{font-style:normal;color:#916334}.nav small{color:#60756a}.sheet{background:#fffefb;border:1px solid #dce4d8;border-radius:19px;padding:38px 43px;box-shadow:0 18px 40px -28px #254837}h1{font-size:31px;line-height:1.24;letter-spacing:-.035em;font-weight:740;margin:0 0 12px}.step{font-size:11px;font-weight:750;letter-spacing:.11em;text-transform:uppercase;color:#2d6552;margin-bottom:12px}p{color:#52685e;max-width:630px}.setup{display:flex;align-items:flex-start;gap:37px;margin-top:27px}.setup img{width:222px;height:222px;border:1px solid #dce4d8;border-radius:14px;padding:8px;background:#fff}.manual{padding-top:9px;min-width:0}.manual h2{font-size:16px;margin-bottom:7px;font-weight:700}.manual code{display:inline-block;background:#edf3eb;border:1px solid #d9e3d7;border-radius:8px;font:550 18px ui-monospace,monospace;letter-spacing:.06em;padding:10px 13px;color:#244c3e}label{display:block;font-weight:690;font-size:14px;margin:22px 0 7px}input{display:block;height:48px;padding:10px 13px;border:1px solid #aabbb2;border-radius:9px;font:inherit;background:#ffffff;color:#152b23}.otp{width:228px;letter-spacing:.28em;font:550 24px ui-monospace,monospace;height:54px}.split{display:flex;gap:9px}.split input{width:46px;text-align:center;height:54px;font:550 24px ui-monospace,monospace;padding:8px;border:1px solid #aabbb2;border-radius:9px}.split input:focus,.otp:focus{outline:2px solid #2a6b55;outline-offset:2px;border-color:#2a6b55}.submit{margin-top:23px;border:0;border-radius:9px;padding:12px 22px;background:#235341;color:#fffefb;font:650 14px system-ui;cursor:pointer}.foot{border-top:1px solid #dbe4d8;margin-top:30px;padding-top:16px;color:#687e72;font-size:12px}.aside{margin-top:25px;color:#61736b;font-size:13px}a{color:#2a6753}.note{font-size:13px;line-height:1.7;margin-top:10px}.badge{display:inline-block;border-radius:7px;background:#e8f1e8;color:#295b48;font-size:11px;padding:3px 8px;margin-bottom:20px}@media(max-width:660px){.setup{flex-direction:column;gap:20px}.sheet{padding:28px 24px}.nav small{display:none}h1{font-size:27px}}
</style>${head}</head><body><main><header class="nav"><span class="brand">meridian <i>workspace</i></span><small>Secure workspace · Local test app</small></header><section class="sheet">${body}</section><div class="foot">Meridian is a local fixture used for testing TOTPly authentication flows. No real accounts are present.</div></main></body></html>`;

export function createTestSite() {
  const events = [];
  const slots = new Map();
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const send = (body, status = 200, type = 'text/html; charset=utf-8') => { response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); response.end(body); };
    const p = url.pathname;
    if (p === '/setup') {
      const title = url.searchParams.get('issuer') || 'Meridian';
      const account = url.searchParams.get('account') || 'alex@example.test';
      const key = url.searchParams.get('key') || TEST_SECRETS.sha1;
      const extra = new URLSearchParams({ issuer: title, secret: key, ...(url.searchParams.get('digits') ? { digits: url.searchParams.get('digits') } : {}), ...(url.searchParams.get('algorithm') ? { algorithm: url.searchParams.get('algorithm') } : {}), ...(url.searchParams.get('period') ? { period: url.searchParams.get('period') } : {}) }).toString();
      const uri = `otpauth://totp/${encodeURIComponent(title + ':' + account)}?${extra}`;
      const src = url.searchParams.get('image') === 'missing' ? '/assets/missing.png' : url.searchParams.get('image') === 'data' ? testQrPng(uri) : `/qr/${slots.size + 1}.png`;
      if (url.searchParams.get('image') !== 'data') slots.set(`/qr/${slots.size + 1}.png`, uri);
      // The manual key sits behind a reveal control, as it does on many real enrollment pages.
      return send(page('Set up two-factor authentication · Meridian', `<div class="step">Account security · Authenticator setup</div><h1>Set up two-factor authentication</h1><p>Protect your workspace with an authenticator app. Scan the QR code with your phone or add the setup key manually.</p><div class="setup"><img id="qr" src="${src}" width="222" height="222" alt="Authenticator setup QR code"><div class="manual"><h2>Can’t scan the QR code?</h2><p>Enter this setup key into your preferred authenticator.</p><code id="setup-key">${key.match(/.{1,4}/g).join(' ')}</code><p class="note">Or <button type="button" id="reveal" style="border:0;background:none;padding:0;color:#28614e;text-decoration:underline;font:inherit;cursor:pointer">enter a setup key manually</button>.</p><div id="manual-slot"></div></div></div><button type="button" class="submit" id="next">Continue setup</button>`, `<script>
      const reveal = document.getElementById('reveal'); reveal.addEventListener('click', () => { if(document.getElementById('manual-secret')) return; const label=document.createElement('label'); label.htmlFor='manual-secret';label.textContent='Setup key';const input=document.createElement('input');input.id='manual-secret';input.name='otp_setup_secret';input.value=${JSON.stringify(url.searchParams.get('input-key') || key)};input.style.cssText='margin-top:9px;font:500 17px ui-monospace,monospace;letter-spacing:.06em';document.getElementById('manual-slot').append(label,input); });
      </script>`));
    }
    if (p.startsWith('/qr/') && slots.has(p)) { events.push(`qr:${p}`); return send(Buffer.from(testQrPng(slots.get(p)).split(',')[1], 'base64'), 200, 'image/png'); }
    if (p === '/assets/qr.png' || p === '/assets/qr-frame.png') return send(Buffer.from(testQrPng(url.searchParams.get('data') ?? `otpauth://totp/${encodeURIComponent(url.searchParams.get('issuer') || 'Meridian')}:${encodeURIComponent(url.searchParams.get('account') || 'second@example.test')}?secret=${url.searchParams.get('key') || TEST_SECRETS.sha1}&issuer=${encodeURIComponent(url.searchParams.get('issuer') || 'Meridian')}`).split(',')[1], 'base64'), 200, 'image/png');
    if (p === '/assets/missing.png') return send('', 404);
    const variant = p.split('/')[1];
    if (p === '/submitted') {
      const data = Object.fromEntries(url.searchParams);
      events.push({ submitted: data, complete: Object.values(data).join('').length > 0 });
      return send(page('Verification complete · Meridian', '<div class="step">Workspace secured</div><h1>Submission received</h1><p>The local test page received the form. Check the entered code with your authenticator.</p><a href="/login-single">Return to verification</a>'));
    }
    if (p === '/login' || p === '/login-single' || p === '/login-split' || p === '/login-raw' || p === '/login-many' || p === '/login-pin' || p === '/login-password' || p === '/login-wrong' || p === '/login-decoy' || p === '/login-aria' || p === '/login-unicode' || p === '/login-elsewhere') {
      const title = variant === 'login-elsewhere' ? 'Unrelated Site' : 'Meridian';
      let body = '<div class="step">Sign in · Verification required</div><h1>Two-factor authentication</h1><p>Enter the 6-digit verification code from your authenticator app.</p><form id="verify" method="get" action="/submitted"><label for="otp">Authentication code</label><input id="otp" name="otp" class="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000"><button type="submit" class="submit" id="verify-button">Verify</button></form>';
      let script = '';
      if (p === '/login-single') body = body.replace('autocomplete="one-time-code"', 'autocomplete="off"');
      if (p === '/login-raw') body = body.replace('class="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"', 'type="tel" style="width:220px;font:500 22px ui-monospace,monospace;letter-spacing:.15em"');
      if (p === '/login-split' || p === '/login-many') {
        const label = p === '/login-many' ? 'Access verification' : 'Security verification';
        body = `<div class="step">Sign in · Verification required</div><h1>${p === '/login-many' ? 'Enter your authentication code' : 'Confirm your sign-in'}</h1>${p === '/login-many' ? '<p>We sent your account to the authenticator app. Security verification is required to continue.</p>' : '<p>Enter your 6-digit verification code from your authenticator app.</p>'}<form id="verify" method="get" action="/submitted"><fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:690;font-size:14px;padding:0;margin-top:19px">${label}</legend><div class="split" aria-label="${label}">${Array.from({ length: 6 }, (_, i) => `<input aria-label="Code digit ${i + 1}" name="digit${i}" type="text" inputmode="numeric" maxlength="1" ${p === '/login-many' ? '' : 'autocomplete="one-time-code"'} />`).join('')}</div></fieldset><button type="submit" class="submit" id="verify-button">Verify</button></form>`;
        if (p === '/login-many') script = `<script>const boxes=[...document.querySelectorAll('.split input')];boxes.forEach((box,i)=>{box.addEventListener('input',()=>{if(box.value && i+1<boxes.length) boxes[i+1].focus();});});</script>`;
      }
      if (p === '/login-pin') body = body.replace('authentication code', 'Account PIN').replace('Authentication code', 'Account PIN');
      if (p === '/login-password') body = body.replace('Two-factor authentication', 'Password verification').replace('Enter the 6-digit verification code from your authenticator app.', 'Enter your password to continue.').replace('<label for="otp">Authentication code</label><input id="otp" name="otp" class="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">', '<label for="otp">Password</label><input id="otp" name="password" type="password" autocomplete="current-password">');
      if (p === '/login-wrong') body = '<div class="step">Sign in · 2FA settings</div><h1>Two-factor authentication</h1><p>Authenticator app is enabled. Recovery codes are available below.</p><label for="otp">Authenticator code (optional)</label><input id="otp" name="email" type="email" autocomplete="email" value="alex@example.test" maxlength="6"><input type="password" aria-label="Current password" name="password" id="current-password"><form id="verify" method="get" action="/submitted"><label for="search">Search workspace</label><input id="search" name="search" type="search" value="authenticator code"></form>';
      if (p === '/login-decoy') body = '<div class="step">Sign in · Email verification</div><h1>Check your email</h1><p>We emailed a six-digit code. Email verification codes must be entered here, not your authenticator code.</p><form id="verify" method="get" action="/submitted"><label for="mailcode">Email verification code</label><input id="mailcode" name="email_code" type="text" inputmode="numeric" maxlength="6"><button type="submit" class="submit" id="verify-button">Verify email</button></form>';
      if (p === '/login-aria') body = '<div class="step">Sign in · Verify identity</div><h1>Confirm your identity</h1><p>Enter the passcode from your authenticator app to continue.</p><form id="verify" method="get" action="/submitted"><input id="otp" name="field" type="text" inputmode="numeric" maxlength="6" aria-label="Verification passcode from your authenticator" aria-describedby="help"><span id="help">Enter the passcode shown on your authenticator. This passcode is not your password.</span><button type="submit" class="submit" id="verify-button">Verify</button></form>';
      if (p === '/login-unicode') body = '<div class="step">Sign in · 验证</div><h1>Two-factor authentication</h1><p>Enter your 6-digit verification code from your authenticator app.</p><form id="verify" method="get" action="/submitted"><label for="otp">Authenticator code</label><input id="otp" name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"><button type="submit" class="submit" id="verify-button">Verify</button></form>';
      return send(page(`${title} · Sign in`, body, script));
    }
    if (p === '/frame') return send('<!doctype html><title>Embeded test</title><iframe src="/login-single" title="Embedded verification"></iframe>');
    if (p === '/other') return send(page('Other', '<h1>Other site</h1>'));
    return send('<h1>Not found</h1>', 404);
  });
  return { server, events, listen: async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); return `http://localhost:${server.address().port}`; }, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
