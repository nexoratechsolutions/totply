/**
 * Firefox smoke integration suite. Uses Selenium + geckodriver because Playwright's
 * bundled Firefox does not load temporary extensions. All network traffic is local.
 */
import { Builder, By, until } from 'selenium-webdriver';
import firefox from 'selenium-webdriver/firefox.js';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestSite, expectedTotp, TEST_SECRETS } from '../../scripts/serve-test-site.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PASSCODE = 'TotPly e2e local fixture passphrase';
const testPin = '731946';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
let failed = false;
let driver, addonId, uuid, bridgeHandle, tempRoot, site, browserVersion = 'Firefox';
let base, host;

function check(condition, message) { if (!condition) throw new Error(message); }

async function test(name, fn) {
  const start = performance.now();
  try {
    await fn();
    results.push({ name, pass: true, ms: Math.round(performance.now() - start) });
    console.log(`  PASS  ${name} (${Math.round(performance.now() - start)}ms)`);
  } catch (problem) {
    failed = true;
    results.push({ name, pass: false, error: problem.message.split('\n')[0] });
    console.log(`  FAIL  ${name}\n        ${problem.message.split('\n').slice(0, 4).join('\n        ')}`);
  }
}

async function waitFor(fn, timeout = 12000, interval = 120, what = null) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { last = await fn(); if (last) return last; } catch (problem) { last = problem; }
    await sleep(interval);
  }
  throw new Error(`Condition not reached after ${timeout}ms waiting for ${what ?? 'condition'}${last instanceof Error ? `: ${last.message}` : ''}`);
}

async function text() { return (await driver.executeScript('return document.body ? document.body.innerText : ""')) ?? ''; }
async function waitText(fragment, timeout = 12000) {
  // Case-insensitive: CSS text-transform changes rendered innerText (e.g. uppercased eyebrows).
  return waitFor(async () => (await text()).toLowerCase().includes(fragment.toLowerCase()), timeout, 100, `text "${fragment}"`);
}
async function waitCss(selector, timeout = 12000) {
  return waitFor(async () => (await driver.findElements(By.css(selector))).length > 0, timeout, 100, `selector "${selector}"`);
}
async function fillCss(selector, value) {
  const element = await waitFor(async () => {
    const found = await driver.findElements(By.css(selector));
    return found[0];
  });
  await element.click();
  await element.sendKeys('\uE009a\uE003'); // Ctrl+A, Delete (clears any existing value)
  await element.sendKeys(value);
}
async function clickCss(selector) {
  const element = await waitFor(async () => {
    const found = await driver.findElements(By.css(selector));
    return found[0];
  });
  await element.click();
}
async function pageWith(url) {
  await driver.switchTo().newWindow('tab');
  await driver.get(url);
  await sleep(250);
}
async function switchTo(handle) { await driver.switchTo().window(handle); }
async function closeCurrent() { await driver.close(); await switchTo(bridgeHandle); }

async function command(type, payload = {}) {
  const previous = await driver.getWindowHandle();
  await switchTo(bridgeHandle);
  let response;
  try {
    response = await driver.executeAsyncScript(`
      const done = arguments[arguments.length - 1];
      const message = arguments[0];
      Promise.resolve(browser.runtime.sendMessage(message))
        .then((result) => done(result))
        .catch((error) => done({ ok: false, error: { message: error && error.message ? error.message : String(error) } }));
    `, { type, ...payload });
  } finally {
    await switchTo(previous).catch(() => {});
  }
  if (!response?.ok) throw new Error(`${type}: ${response?.error?.message ?? 'no response'}`);
  return response.data;
}

async function overlayInfo() {
  return driver.executeScript(`
    const host = document.getElementById('totply-code-card');
    const root = host && host.shadowRoot;
    const card = root && root.querySelector('.card');
    if (!card) return null;
    return {
      text: card.textContent || '',
      buttons: [...card.querySelectorAll('button')].map((button) => button.textContent.trim()),
      codes: [...card.querySelectorAll('[data-tp-code]')].map((node) => node.textContent.trim()),
      selects: [...card.querySelectorAll('select option')].map((option) => ({ value: option.value, text: option.textContent.trim() })),
    };
  `);
}
async function pillInfo() {
  return driver.executeScript(`
    const root = document.getElementById('totply-code-card')?.shadowRoot;
    const pill = root && root.querySelector('.pill');
    return pill ? pill.textContent.trim() : null;
  `);
}
async function clickPill() {
  return driver.executeScript(`
    const pill = document.getElementById('totply-code-card')?.shadowRoot?.querySelector('.pill');
    if (!pill) return false;
    pill.click();
    return true;
  `);
}
async function waitOverlay(fragment, timeout = 12000) {
  return waitFor(async () => {
    const info = await overlayInfo();
    if (info && info.text.includes(fragment)) return info;
    if (!info) await clickPill();
    return null;
  }, timeout);
}
async function clickOverlayButton(label) {
  const clicked = await driver.executeScript(`
    const root = document.getElementById('totply-code-card')?.shadowRoot;
    if (!root) return false;
    const button = [...root.querySelectorAll('button')].find((node) => node.textContent.trim() === arguments[0]);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  `, label);
  check(clicked, `Overlay button not available: ${label}`);
}
async function selectOverlayOption(value) {
  const ok = await driver.executeScript(`
    const root = document.getElementById('totply-code-card')?.shadowRoot;
    const select = root?.querySelector('select');
    if (!select) return false;
    select.value = arguments[0];
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  `, value);
  check(ok, 'Overlay account select not available');
}

async function firefoxExecutable() {
  if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\Mozilla Firefox\\firefox.exe', 'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe']
    : process.platform === 'darwin'
      ? ['/Applications/Firefox.app/Contents/MacOS/firefox']
      : ['/snap/firefox/current/usr/lib/firefox/firefox', '/usr/bin/firefox', '/snap/bin/firefox'];
  return candidates.find((candidate) => existsSync(candidate)) ?? 'firefox';
}

function firefoxVersion() {
  try { return process.env.FIREFOX_VERSION || 'Firefox (system)'; } catch { return 'Firefox'; }
}

try {
  site = createTestSite();
  base = await site.listen();
  host = new URL(base).host;
  const tempBase = (await firefoxExecutable()).includes('/snap/') ? join(root, '.tmp') : tmpdir();
  await mkdir(tempBase, { recursive: true });
  tempRoot = await mkdtemp(join(tempBase, 'totply-firefox-'));
  const extensionDir = join(tempRoot, 'extension');
  const profileDir = join(tempRoot, 'profile');
  await mkdir(profileDir);
  await cp(join(root, 'dist', 'firefox'), extensionDir, { recursive: true });
  const manifestPath = join(extensionDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  // Firefox native optional-permission prompts cannot be accepted by WebDriver. Use a test-only
  // copy with host permissions declared so detection and dynamic content scripts can be exercised.
  manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), ...(manifest.optional_host_permissions ?? [])])];
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  // Firefox WebDriver cannot see closed shadow roots; open it only in the temporary test copy.
  const contentPath = join(extensionDir, 'content.js');
  const source = await readFile(contentPath, 'utf8');
  const opened = source.replace('attachShadow({mode:"closed"})', 'attachShadow({mode:"open"})');
  if (opened === source) throw new Error('Could not adapt the Firefox test content script shadow root.');
  await writeFile(contentPath, opened);

  process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS = '1';
  const options = new firefox.Options();
  options.setBinary(await firefoxExecutable());
  options.addArguments('-headless');
  options.addArguments('-profile', profileDir);
  options.setPreference('xpinstall.signatures.required', false);
  options.setPreference('extensions.experiments.enabled', true);
  driver = await new Builder().forBrowser('firefox').setFirefoxOptions(options).build();
  await driver.manage().setTimeouts({ implicit: 0, pageLoad: 30000, script: 30000 });
  browserVersion = (await driver.getCapabilities()).get('browserVersion') || browserVersion;
  addonId = await driver.installAddon(extensionDir, true);
  await driver.setContext(firefox.Context.CHROME);
  const policy = await driver.executeScript(`
    const policy = WebExtensionPolicy.getByID(arguments[0]);
    return policy ? { uuid: policy.mozExtensionHostname } : null;
  `, addonId);
  await driver.setContext(firefox.Context.CONTENT);
  if (!policy?.uuid) throw new Error('Installed Firefox addon did not expose an extension UUID.');
  uuid = policy.uuid;
  await driver.switchTo().newWindow('tab');
  bridgeHandle = await driver.getWindowHandle();
  await driver.get(`moz-extension://${uuid}/options.html`);
  await sleep(700);
  console.log(`\nFirefox ${browserVersion} • extension ${addonId}`);
} catch (startup) {
  console.log('Firefox startup error:', startup.message.split('\n')[0]);
  failed = true;
}

if (driver && uuid) {
  await test('onboarding creates an encrypted local vault without storing the passcode', async () => {
    await pageWith(`moz-extension://${uuid}/popup.html`);
    const popupHandle = await driver.getWindowHandle();
    await waitCss('#new-vault-password');
    await fillCss('#new-vault-password', PASSCODE);
    await fillCss('#confirm-vault-password', PASSCODE);
    await clickCss('button[type="submit"]');
    await waitText('Your authenticator, ready when you are.', 15000);
    await switchTo(bridgeHandle);
    const stored = await driver.executeAsyncScript(`
      const done = arguments[arguments.length - 1];
      (async () => {
        const request = indexedDB.open('totply-vault');
        const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
        const tx = db.transaction('sealed', 'readonly');
        const get = tx.objectStore('sealed').get('v1');
        const record = await new Promise((resolve, reject) => { get.onsuccess = () => resolve(get.result); get.onerror = () => reject(get.error); });
        const local = await browser.storage.local.get(null);
        const session = await browser.storage.session.get(null);
        done({ record, local, session });
      })().catch((error) => done({ error: error.message }));
    `);
    check(stored.record?.format === 'totply-vault' && stored.record.cipher.name === 'AES-256-GCM' && stored.record.kdf.iterations === 600000, 'Wrong vault envelope');
    check(!JSON.stringify(stored).includes(PASSCODE), 'Passcode appears in stored storage');
    await switchTo(popupHandle);
    const snap = await command('app.snapshot');
    check(snap.hasVault && snap.unlocked && snap.lockType === 'password', 'Vault did not unlock after onboarding');
    await closeCurrent();
  });

  await test('manual account shows a verified 8-digit SHA-256 code', async () => {
    await pageWith(`moz-extension://${uuid}/popup.html`);
    await waitCss('.add-account-button');
    await clickCss('.add-account-button');
    await waitCss('.account-dialog');
    await fillCss('.account-dialog input[name="issuer"]', 'Test Service');
    await fillCss('.account-dialog input[name="accountName"]', 'alex@example.test');
    await fillCss('.account-dialog input[name="secret"]', 'JBSWY3DPEHPK3PXP');
    await fillCss('.account-dialog input[name="site"]', host);
    await driver.executeScript(`
      const dialog = document.querySelector('.account-dialog');
      const setSelect = (name, value) => { const node = dialog.querySelector('select[name="' + name + '"]'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(node, value); node.dispatchEvent(new Event('change', { bubbles: true })); };
      setSelect('digits', '8'); setSelect('algorithm', 'SHA256');
    `);
    await clickCss('.account-dialog button[type="submit"]');
    await waitFor(async () => (await command('app.snapshot')).accounts.length === 1);
    const account = (await command('app.snapshot')).accounts[0];
    check(account.digits === 8 && account.algorithm === 'SHA256' && account.site === host && !Object.hasOwn(account, 'secret'), 'Account metadata incorrect or secret leaked');
    const shown = await waitFor(async () => {
      const value = (await driver.executeScript(`return document.querySelector('.code')?.textContent?.trim() || ''`)) ?? '';
      return /^\d{4} \d{4}$/.test(value) ? value : null;
    }, 8000);
    const expected = expectedTotp('JBSWY3DPEHPK3PXP', Date.now(), 'sha256', 8);
    const expectedNext = expectedTotp('JBSWY3DPEHPK3PXP', Date.now() - 30000, 'sha256', 8);
    check(shown.replaceAll(' ', '') === expected || shown.replaceAll(' ', '') === expectedNext, 'Displayed eight-digit code does not verify');
    await command('account.delete', { id: account.id });
    await closeCurrent();
  });

  await test('lock rejects a wrong passcode, unlocks, and changes to a numeric PIN', async () => {
    await pageWith(`moz-extension://${uuid}/popup.html`);
    await waitCss('button[aria-label="Lock vault"]');
    await clickCss('button[aria-label="Lock vault"]');
    await waitText('Your vault is locked');
    await fillCss('#vault-passcode', 'This is not the right passcode');
    await clickCss('button[type="submit"]');
    await waitCss('.form-alert');
    await fillCss('#vault-passcode', PASSCODE);
    await clickCss('button[type="submit"]');
    await waitCss('.add-account-button', 15000);
    await clickCss('button[aria-label="More actions"]');
    await clickCss('[role="menuitem"]');
    await waitCss('#current-passcode');
    await fillCss('#current-passcode', PASSCODE);
    await driver.executeScript(`
      const select = document.querySelector('.pin-change select');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, 'pin'); select.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await fillCss('#replacement-passcode', testPin);
    await fillCss('#confirm-new-passcode', testPin);
    await clickCss('.pin-change button[type="submit"]');
    await waitFor(async () => (await command('app.snapshot')).lockType === 'pin');
    await waitFor(async () => (await driver.executeScript(`return document.querySelector('.pin-callout code')?.textContent || ''`)) === testPin);
    await closeCurrent();
  });

  await test('setup QR detection, review tab save, and duplicate detection work on Firefox', async () => {
    await command('settings.update', { settings: { detection: true, autofill: 'ask', theme: 'light', autoLockMs: 300000 } });
    await pageWith(`${base}/setup?issuer=Meridian&account=alex@example.test`);
    const offer = await waitOverlay('Add this account to TOTPly?');
    check(offer.text.includes('Meridian') && offer.text.includes('alex@example.test'), 'Setup offer missing detected identity');
    const setupHandle = await driver.getWindowHandle();
    const before = (await command('app.snapshot')).accounts.length;
    const handlesBefore = await driver.getAllWindowHandles();
    await clickOverlayButton('Review & save');
    const reviewHandle = await waitFor(async () => {
      const handles = await driver.getAllWindowHandles();
      return handles.find((handle) => !handlesBefore.includes(handle));
    }, 10000);
    await switchTo(reviewHandle);
    await waitText('Save this authenticator?');
    await waitText('Meridian');
    await fillCss('.account-dialog input[name="accountName"]', 'alex.edited@example.test');
    const stillBefore = (await command('app.snapshot')).accounts.length;
    check(stillBefore === before, 'Editing the review auto-saved an account');
    await switchTo(reviewHandle);
    await clickCss('.account-dialog button[type="submit"]');
    await waitFor(async () => (await command('app.snapshot')).accounts.length === before + 1);
    const stored = (await command('app.snapshot')).accounts.find((account) => account.accountName === 'alex.edited@example.test');
    check(stored && stored.site === host, 'Reviewed username or loopback site was not saved');
    await driver.close();
    await switchTo(setupHandle);
    await driver.get(`${base}/setup?issuer=Meridian&account=alex@example.test`);
    const existing = await waitOverlay('This account is already saved.');
    check(existing.text.includes('Meridian'), 'Existing account overlay missing identity');
    check((await command('app.snapshot')).accounts.length === before + 1, 'Duplicate account was created');
  });

  await test('verification prompt requires approval, fills the matching code, and never submits', async () => {
    await command('settings.update', { settings: { autofill: 'ask' } });
    await driver.get(`${base}/login-single`);
    const offer = await waitOverlay('Use your saved authenticator?');
    check(!(await driver.findElement(By.css('#otp')).getAttribute('value')), 'Code was filled without approval');
    await clickOverlayButton('Fill code');
    await waitOverlay('Ready when you are.');
    const value = await waitFor(async () => {
      const current = await driver.findElement(By.css('#otp')).getAttribute('value');
      return /^\d{6}$/.test(current) ? current : null;
    });
    const expectedNow = expectedTotp(TEST_SECRETS.sha1);
    const expectedPrev = expectedTotp(TEST_SECRETS.sha1, Date.now() - 30000);
    check(value === expectedNow || value === expectedPrev, 'Filled single-field code incorrect');
    check((await driver.getCurrentUrl()).includes('/login-single'), 'Extension navigated or submitted the form');
    check(site.events.every((event) => !event.submitted), 'Extension submitted a form');
    check(!offer.text.includes('submitted the'), 'Unexpected offer text');
  });

  await test('unsafe fields stay untouched and split boxes fill without submitting', async () => {
    await driver.get(`${base}/login-password`);
    await sleep(900);
    check(!(await overlayInfo()) && !(await pillInfo()), 'Prompt incorrectly shown for password field');
    await driver.get(`${base}/login-split`);
    await waitOverlay('Use your saved authenticator?');
    await clickOverlayButton('Fill code');
    await waitOverlay('Ready when you are.');
    const joined = await waitFor(async () => {
      const value = await driver.executeScript(`return [...document.querySelectorAll('.split input')].map((node) => node.value).join('');`);
      return /^\d{6}$/.test(value) ? value : null;
    });
    const expectedNow = expectedTotp(TEST_SECRETS.sha1);
    const expectedPrev = expectedTotp(TEST_SECRETS.sha1, Date.now() - 30000);
    check(joined === expectedNow || joined === expectedPrev, 'Filled split code incorrect');
    check(site.events.every((event) => !event.submitted), 'Split form was submitted automatically');
    await driver.executeScript(`const box = document.querySelectorAll('.split input')[5]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(box, '9'); box.dispatchEvent(new Event('input', { bubbles: true }));`);
    await sleep(700);
    const edited = await driver.executeScript(`return [...document.querySelectorAll('.split input')].map((node) => node.value).join('');`);
    check(edited.endsWith('9'), 'Extension overwrote user-entered split digit');
  });

  await test('encrypted backup export rejects an unauthenticated decrypt and round-trips a preview', async () => {
    const exported = await command('backup.export', { passphrase: 'Backup Specific Independent Passphrase' });
    check(!exported.includes(TEST_SECRETS.sha1) && JSON.parse(exported).cipher.name === 'AES-256-GCM', 'Backup is plaintext or wrong format');
    let rejected = false;
    try { await command('backup.import', { text: exported, passphrase: 'The wrong backup password' }); } catch { rejected = true; }
    check(rejected, 'Wrong backup password accepted');
    const preview = await command('backup.preview', { text: exported, passphrase: 'Backup Specific Independent Passphrase' });
    check(preview.newCount === 0 && preview.duplicateCount === (await command('app.snapshot')).accounts.length, 'Backup preview mismatch');
    check(!JSON.stringify(preview).includes(TEST_SECRETS.sha1), 'Backup preview leaked a secret');
  });
}

if (driver) await driver.quit().catch(() => {});
if (site) await site.close().catch(() => {});
if (tempRoot) await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
console.log(`\n${results.filter((result) => result.pass).length}/${results.length} Firefox smoke checks passed`);
if (failed) process.exitCode = 1;
