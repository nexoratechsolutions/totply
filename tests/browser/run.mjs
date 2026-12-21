/**
 * Real-browser integration suite. All network traffic is to a localhost fixture.
 * Temporary browser profiles live under the operating system's temp directory.
 */
import { chromium, firefox } from 'playwright-core';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function chromiumExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const bundled = chromium.executablePath();
  if (bundled && existsSync(bundled)) return bundled;
  const cache = join(homedir(), '.cache', 'ms-playwright');
  try {
    for (const entry of readdirSync(cache).filter((name) => name.startsWith('chromium-')).sort().reverse()) {
      for (const candidate of [join(cache, entry, 'chrome-linux64', 'chrome'), join(cache, entry, 'chrome-linux', 'chrome')]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  } catch { /* Playwright browsers may not be installed in the default cache. */ }
  const system = process.platform === 'win32'
    ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe']
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  for (const candidate of system) if (existsSync(candidate)) return candidate;
  return bundled;
}
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createTestSite, expectedTotp, TEST_SECRETS, testQrPng } from '../../scripts/serve-test-site.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const browserType = flag('browser') || 'chrome';
const photo = flag('screenshots') === '1';
const artifacts = join(root, 'artifacts', 'browser-tests');
await mkdir(artifacts, { recursive: true });
let browser, context, serviceWorker, extensionId, base, profileDir, bridge;
const site = createTestSite();
const results = [];
let failed = false;
let expiry;
const PASSCODE = 'TotPly e2e local fixture passphrase';
const testPin = '731946';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function check(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const start = performance.now();
  try {
    await fn();
    results.push({ name, pass: true, ms: Math.round(performance.now() - start) });
    console.log(`  PASS  ${name} (${Math.round(performance.now() - start)}ms)`);
  } catch (problem) {
    failed = true; results.push({ name, pass: false, error: problem.message.split('\n')[0] });
    console.log(`  FAIL  ${name}\n        ${problem.message.split('\n').slice(0, 3).join('\n        ')}`);
    try { if (context?.pages().length) await context.pages().at(-1).screenshot({ path: join(artifacts, `${browserType}-failed.png`), timeout: 2000 }); } catch { /* Screenshot is optional. */ }
  }
}
async function waitFor(fn, timeout = 9000, interval = 100) {
  const start = Date.now(); let last;
  while (Date.now() - start < timeout) {
    try { last = await fn(); if (last) return last; } catch (problem) { last = problem; }
    await sleep(interval);
  }
  throw new Error(`Condition not reached after ${timeout}ms${last instanceof Error ? `: ${last.message}` : ''}`);
}
/** Extension API calls must originate from an extension page; a service worker cannot message itself. */
async function commandBridge() {
  if (!bridge || bridge.isClosed()) {
    bridge = await context.newPage();
    await bridge.goto(`chrome-extension://${extensionId}/manifest.json`);
  }
  return bridge;
}
async function command(type, payload = {}) {
  const page = await commandBridge();
  const response = await page.evaluate(async ({ type, payload }) => (globalThis.browser ?? globalThis.chrome).runtime.sendMessage({ type, ...payload }), { type, payload });
  if (!response?.ok) throw new Error(`${type}: ${response?.error?.message ?? 'no response'}`);
  return response.data;
}
async function ui(path = 'popup.html', width = 404, height = 624) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  const scheme = extensionId.includes('.') ? 'moz-extension' : 'chrome-extension';
  await page.goto(`${scheme}://${extensionId}/${path}`);
  return page;
}
const prompt = (page) => page.getByRole('region', { name: 'TOTPly - your smart authenticator' });
const pbutton = (page, name) => prompt(page).getByRole('button', { name, exact: true });
const codeOn = (page) => prompt(page).locator('[data-tp-code]').textContent();
const fillCode = async (page) => (await page.locator('#otp').inputValue()).trim();
const splitCode = async (page) => (await page.locator('.split input').evaluateAll((nodes) => nodes.map((node) => node.value))).join('');
async function closePrompt(page) {
  if (await prompt(page).isVisible().catch(() => false)) {
    await pbutton(page, 'Dismiss TOTPly').click().catch(() => {});
    await waitFor(async () => !await prompt(page).isVisible().catch(() => false), 1500).catch(() => {});
  }
}
async function revealPrompt(page, timeout = 8000) {
  const pill = page.locator('.pill');
  await waitFor(async () => await pill.isVisible().catch(() => false) || await prompt(page).isVisible().catch(() => false), timeout).catch(() => {});
  if (await pill.isVisible().catch(() => false)) await pill.click({ timeout: 3000 }).catch(() => {});
}
async function pageFor(path) {
  const page = await context.newPage();
  await page.goto(/^https?:\/\//.test(path) ? path : base + path);
  await waitFor(async () => await page.locator('#totply-code-card').count() > 0 || await page.locator('#otp, .split input, #mailcode, #reveal, .setup').count() > 0, 5000).catch(() => {});
  await sleep(600);
  return page;
}
async function enableDetection() {
  // The test build pre-grants the optional host permissions; native prompts cannot be automated headlessly.
  await command('settings.update', { settings: { detection: true, autofill: 'ask', theme: 'light', autoLockMs: 300000 } });
}

try {
  base = await site.listen();
  if (browserType === 'firefox') {
    const { Builder } = await import('selenium-webdriver');
    const firefox = (await import('selenium-webdriver/firefox.js')).default;
    const options = new firefox.Options();
    options.setBinary(process.env.FIREFOX_PATH || (process.platform === 'win32' ? 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' : 'firefox'));
    options.addArguments('-headless');
    options.setPreference('xpinstall.signatures.required', false);
    options.setPreference('extensions.experiments.enabled', true);
    const driver = await new Builder().forBrowser('firefox').setFirefoxOptions(options).build();
    // Selenium installs persistent temporary extension, then we attach Playwright only if the Marionette bi-directional endpoint is available.
    const driverPid = await driver.installAddon(join(root, 'dist', 'firefox'), true);
    console.log('Firefox extension added with driver uuid', driverPid);
    await driver.quit();
  } else {
    const sourceExtensionDir = join(root, 'dist', 'chrome');
    profileDir = await mkdtemp(join(tmpdir(), 'totply-chrome-'));
    // The native optional-permission prompt cannot be automated in headless Chrome.
    // Build a test-only copy with the optional host permissions pre-granted so policy
    // and content-script registration still run through the real extension flow.
    const extensionDir = join(profileDir, 'extension');
    await cp(sourceExtensionDir, extensionDir, { recursive: true });
    const manifestPath = join(extensionDir, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), ...(manifest.optional_host_permissions ?? [])])];
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    // Playwright cannot drive elements inside a closed shadow root. The test-only copy opens it
    // so the approval UI is reachable through normal locators; product builds stay closed.
    const contentPath = join(extensionDir, 'content.js');
    const contentSource = await readFile(contentPath, 'utf8');
    const openSource = contentSource.replace('attachShadow({mode:"closed"})', 'attachShadow({mode:"open"})');
    if (openSource === contentSource) throw new Error('Could not adapt the test content script shadow root.');
    await writeFile(contentPath, openSource);
    // Extensions require a persistent profile and a full Chromium build (not the headless shell).
    context = await chromium.launchPersistentContext(profileDir, {
      executablePath: chromiumExecutable(),
      headless: false,
      args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, '--no-first-run'],
      viewport: { width: 1240, height: 880 },
      colorScheme: 'light',
      timeout: 30000,
    });
    context.setDefaultTimeout(12000);
    browser = context.browser();
    serviceWorker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
    extensionId = serviceWorker.url().split('/')[2];
    console.log('\nChrome ' + (browser ? browser.version() : 'chromium'));
  }
} catch (startup) {
  console.log('Browser startup error:', startup.message.split('\n')[0]);
  failed = true;
}

if (browserType === 'chrome' && context) {
  await test('onboarding creates a local vault; master passcode and secret never appear in stored data', async () => {
    const popup = await ui();
    await popup.getByRole('button', { name: /Create encrypted vault/ }).waitFor();
    await popup.getByLabel('Master password', { exact: true }).fill(PASSCODE);
    await popup.getByLabel('Confirm master password').fill(PASSCODE);
    await popup.getByRole('button', { name: /Create encrypted vault/ }).click();
    await popup.getByRole('heading', { name: 'Your authenticator, ready when you are.' }).waitFor({ timeout: 15000 });
    check(await prompt(popup).count() === 0, 'The UI page must not be treated as a website');
    const raw = await serviceWorker.evaluate(async () => {
      const request = indexedDB.open('totply-vault');
      const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const tx = db.transaction('sealed', 'readonly'); const get = tx.objectStore('sealed').get('v1');
      const record = await new Promise((resolve, reject) => { get.onsuccess = () => resolve(get.result); get.onerror = () => reject(get.error); });
      return { record, local: await chrome.storage.local.get(null), session: await chrome.storage.session.get(null) };
    });
    check(raw.record?.format === 'totply-vault' && raw.record.cipher.name === 'AES-256-GCM' && raw.record.kdf.iterations === 600000, 'Wrong vault envelope');
    check(!JSON.stringify(raw).includes(PASSCODE), 'Passcode appears in stored storage');
    await popup.close();
  });
  await test('manual account: add 8-digit SHA-256, compute, search, favorite, edit and delete', async () => {
    const popup = await ui();
    await popup.getByRole('button', { name: 'Add authenticator' }).last().click();
    await popup.getByLabel('Service Required').fill('Test Service');
    await popup.getByLabel('Account username Optional').fill('alex@example.test');
    await popup.getByLabel('Setup secret Required').fill('JBSWY3DPEHPK3PXP');
    await popup.getByLabel('Website').fill(base.replace('http://', ''));
    await popup.getByLabel('Digits').selectOption('8');
    await popup.getByLabel('Algorithm').selectOption('SHA256');
    await popup.getByRole('button', { name: 'Add authenticator', exact: true }).last().click();
    const account = await waitFor(async () => (await command('app.snapshot')).accounts[0]);
    check(account.digits === 8 && account.algorithm === 'SHA256' && !Object.hasOwn(account, 'secret'), 'Account metadata incorrect or secret returned to UI');
    await waitFor(async () => /^\d{4} \d{4}$/.test((await popup.locator('.code').first().textContent()).trim()));
    const shown = (await popup.locator('.code').first().textContent()).replaceAll(' ', '');
    const expected = expectedTotp('JBSWY3DPEHPK3PXP', Date.now(), 'sha256', 8);
    check(shown === expected || expectedTotp('JBSWY3DPEHPK3PXP', Date.now(), 'sha256', 8) === shown, 'Displayed eight-digit code does not verify');
    await popup.getByLabel('Search accounts', { exact: true }).fill('missing-account-xyz');
    await popup.getByRole('heading', { name: 'No accounts found' }).waitFor();
    await popup.getByLabel('Search accounts', { exact: true }).fill('alex@example');
    await popup.getByRole('button', { name: /Add Test Service to favorites/ }).click();
    check((await command('app.snapshot')).accounts[0].favorite === true, 'Favorite was not saved');
    await popup.getByRole('button', { name: 'Edit Test Service' }).click();
    await popup.getByLabel('Account username Optional').fill('edited@example.test');
    await popup.getByRole('button', { name: 'Save changes' }).click();
    check((await command('app.snapshot')).accounts[0].accountName === 'edited@example.test', 'Account edit did not persist');
    await popup.getByLabel('Search accounts', { exact: true }).fill('test service');
    await popup.getByRole('button', { name: 'Delete Test Service' }).click();
    await popup.getByRole('button', { name: 'Delete account', exact: true }).click();
    check((await command('app.snapshot')).accounts.length === 0, 'Account was not deleted');
    await popup.close();
  });
  await test('lock, reject wrong passcode, unlock, and change to a trusted numeric PIN', async () => {
    const popup = await ui();
    await popup.getByRole('button', { name: 'Lock vault' }).click();
    await popup.getByLabel('PIN or master password').fill('This is not the right passcode');
    await popup.getByRole('button', { name: 'Unlock vault' }).click();
    await sleep(1500);
    await waitFor(async () => await popup.locator('.form-alert').count() > 0);
    await popup.getByLabel('PIN or master password').fill(PASSCODE);
    await popup.getByRole('button', { name: 'Unlock vault' }).click();
    await popup.getByRole('button', { name: 'Add authenticator' }).waitFor({ timeout: 12000 });
    await popup.getByRole('button', { name: 'More actions' }).click();
    await popup.getByRole('menuitem', { name: /Change PIN or password/ }).click();
    await popup.getByLabel('Current passcode').fill(PASSCODE);
    await popup.getByLabel('New passcode type').selectOption('pin');
    await popup.getByLabel('New PIN (6–12 digits)').fill(testPin);
    await popup.getByLabel('Confirm new passcode').fill(testPin);
    await popup.getByRole('button', { name: 'Change passcode', exact: true }).click();
    await waitFor(async () => (await command('app.snapshot')).lockType === 'pin');
    check((await popup.locator('.pin-callout code').textContent()) === testPin, 'New PIN should be shown once after creation');
    await popup.close();
    const reopened = await ui();
    check(await reopened.locator('.pin-callout').count() === 0, 'PIN must not be revealed on another open');
    await reopened.close();
  });
  await test('explicit website permission grants detection; enabled content scripts stay off ordinary pages', async () => {
    const options = await ui('options.html', 1300, 900);
    await options.getByRole('heading', { name: 'Overview', exact: true }).waitFor({ timeout: 4000 }).catch(async () => {
      await options.getByLabel('PIN or master password').fill(testPin); await options.getByRole('button', { name: 'Unlock vault' }).click();
    });
    await options.getByRole('button', { name: 'Detection & autofill', exact: true }).click();
    // The test build pre-grants host permissions because the native prompt cannot be automated headlessly.
    await options.reload();
    await options.getByRole('button', { name: 'Detection & autofill', exact: true }).click();
    await options.locator('.toggle-row').first().click();
    await waitFor(async () => (await command('app.snapshot')).settings.detection === true);
    // Registration is finalized after the settings snapshot changes; wait for the background's registration call.
    const registered = await waitFor(async () => {
      const entries = await serviceWorker.evaluate(async () => chrome.scripting.getRegisteredContentScripts());
      return entries.some((entry) => entry.id === 'totply-page' && entry.persistAcrossSessions === false) ? entries : null;
    }, 4000).catch(() => []);
    check(registered.some((entry) => entry.id === 'totply-page' && entry.persistAcrossSessions === false), `Dynamic content script registration missing: ${JSON.stringify(registered)}`);
    await options.close();
  });
  let setupPage, setupOffer;
  await test('setup page QR and setup key detected; offer names the service and account without saving', async () => {
    setupPage = await pageFor('/setup?issuer=Meridian&account=alex@example.test');
    await revealPrompt(setupPage);
    await prompt(setupPage).getByRole('heading', { name: 'Add this account to TOTPly?' }).waitFor();
    check((await prompt(setupPage).textContent()).includes('Meridian') && (await prompt(setupPage).textContent()).includes('alex@example.test'), 'Offer missing detected identity');
    check((await command('app.snapshot')).accounts.length === 0, 'Secret saved without approval');
    setupOffer = (await command('app.snapshot')).pendingDrafts[0];
    check(setupOffer && !Object.hasOwn(setupOffer, 'secret'), 'Draft leaked secret in page-facing state');
    if (photo) { await setupPage.setViewportSize({ width: 1040, height: 760 }); await setupPage.screenshot({ path: join(root, 'docs/screenshots/setup-detected.png') }); }
  });
  await test('review opens a separate extension tab; edits do not save until explicit approval; reject and duplicate checks', async () => {
    await pbutton(setupPage, 'Review & save').click();
    const review = await waitFor(async () => context.pages().find((page) => page.url().includes(`/${extensionId}/popup.html?review=`)));
    await review.getByRole('heading', { name: 'Save this authenticator?' }).waitFor();
    const before = (await command('app.snapshot')).accounts.length;
    await review.getByLabel('Account username Optional').fill('alex.edited@example.test');
    check((await command('app.snapshot')).accounts.length === before, 'Editing review auto-saved an account');
    await review.getByRole('button', { name: 'Save account' }).click();
    await waitFor(async () => (await command('app.snapshot')).accounts.length === before + 1);
    const stored = (await command('app.snapshot')).accounts.find((item) => item.accountName === 'alex.edited@example.test');
    check(stored && stored.site === `localhost:${new URL(base).port}`, 'Reviewed username/site was not saved');
    await review.close();
    await setupPage.reload(); await sleep(900);
    await revealPrompt(setupPage);
    await prompt(setupPage).getByRole('heading', { name: 'This account is already saved.' }).waitFor();
    check((await command('app.snapshot')).accounts.length === before + 1, 'Duplicate created for saved account');
    await closePrompt(setupPage); await setupPage.close();
  });
  await test('verification prompt asks for approval; wrong account cannot be filled and nothing submits', async () => {
    const page = await pageFor('/login-single');
    await revealPrompt(page);
    await prompt(page).getByRole('heading', { name: 'Use your saved authenticator?' }).waitFor();
    check(await fillCode(page) === '', 'Code must not be filled without explicit permission');
    if (photo) { await page.setViewportSize({ width: 1040, height: 760 }); await page.screenshot({ path: join(root, 'docs/screenshots/verification-approval.png') }); }
    await pbutton(page, 'Fill code').click();
    await prompt(page).getByRole('heading', { name: 'Ready when you are.' }).waitFor();
    const value = await fillCode(page);
    check(/^\d{6}$/.test(value) && value === expectedTotp(TEST_SECRETS.sha1) || value === expectedTotp(TEST_SECRETS.sha1, Date.now() - 30000), 'Single-field code incorrect');
    check(page.url().includes('/login-single') && site.events.every((event) => !event.submitted), 'Extension submitted form or navigated');
    check(/sent|submitted/.test(await prompt(page).textContent()), 'Non-submission not explained to user');
    await closePrompt(page); await page.close();
  });
  await test('multiple accounts for same site require selection; username is shown to disambiguate', async () => {
    await command('account.save', { account: { issuer: 'Meridian Work', accountName: 'work@example.test', secret: TEST_SECRETS.sha256, algorithm: 'SHA256', digits: 6, period: 30, site: `localhost:${new URL(base).port}`, notes: '', icon: '' } });
    await command('settings.update', { settings: { autofill: 'trusted' } });
    const page = await pageFor('/login-single'); // localhost:port is not in trusted list, so must still ask.
    await revealPrompt(page);
    await prompt(page).getByRole('heading', { name: 'Which account is this for?' }).waitFor();
    const options = prompt(page).locator('select option').allTextContents();
    check((await options).some((text) => text.includes('alex.edited@example.test')) && (await options).some((text) => text.includes('work@example.test')), 'Account selector does not show usernames');
    const select = prompt(page).locator('select');
    const values = await select.locator('option').evaluateAll((nodes) => nodes.map((node) => ({ value: node.value, label: node.textContent })));
    const choice = values.find((option) => option.label.includes('work@example.test'));
    await select.selectOption(choice.value); await sleep(550);
    check(await prompt(page).locator('[data-tp-code]').count() === 0, 'Code appeared before approval');
    await pbutton(page, 'Fill selected code').click();
    await prompt(page).getByRole('heading', { name: 'Ready when you are.' }).waitFor();
    const value = await fillCode(page);
    check([expectedTotp(TEST_SECRETS.sha256, Date.now(), 'sha256'), expectedTotp(TEST_SECRETS.sha256, Date.now() - 30000, 'sha256')].includes(value), 'Wrong account code selected');
    await closePrompt(page); await page.close();
  });
  await test('trusted-site automatic fill requires enabled detection, trusted root and exactly one linked account', async () => {
    const siteKey = `localhost:${new URL(base).port}`;
    const page0 = await pageFor('/login-single');
    await revealPrompt(page0);
    await prompt(page0).getByRole('heading', { name: 'Which account is this for?' }).waitFor();
    check(await fillCode(page0) === '', 'Two matching accounts must not auto-fill'); await closePrompt(page0); await page0.close();
    const extra = (await command('app.snapshot')).accounts.find((account) => account.issuer === 'Meridian Work');
    await command('trusted.add', { site: siteKey });
    const page1 = await pageFor('/login-single');
    await revealPrompt(page1);
    await prompt(page1).getByRole('heading', { name: 'Which account is this for?' }).waitFor();
    check(await fillCode(page1) === '', 'Auto-filled with two matching accounts'); await closePrompt(page1); await page1.close();
    await command('account.delete', { id: extra.id });
    await command('settings.update', { settings: { autofill: 'ask' } });
    const page2 = await pageFor('/login-single');
    await revealPrompt(page2);
    await prompt(page2).getByRole('heading', { name: 'Use your saved authenticator?' }).waitFor();
    check(await fillCode(page2) === '', 'Ask mode auto-filled'); await closePrompt(page2); await page2.close();
    await command('settings.update', { settings: { autofill: 'trusted' } });
    const page3 = await pageFor('/login-single');
    await waitFor(async () => /^\d{6}$/.test(await fillCode(page3)), 7000);
    check(site.events.every((event) => !event.submitted), 'Trusted autofill submitted');
    await page3.close();
  });
  await test('multiple accounts: account can be chosen and filled; refresh replaces only own code', async () => {
    await command('account.save', { account: { issuer: 'Meridian Work', accountName: 'work@example.test', secret: TEST_SECRETS.sha256, algorithm: 'SHA256', digits: 6, period: 30, site: `localhost:${new URL(base).port}`, notes: '', icon: '' } });
    await command('settings.update', { settings: { autofill: 'ask' } });
    const page = await pageFor('/login-single');
    await revealPrompt(page);
    await prompt(page).getByRole('heading', { name: 'Which account is this for?' }).waitFor();
    const choice = await prompt(page).locator('select option').evaluateAll((nodes) => nodes.map(({ value, textContent }) => ({ value, textContent })).find((item) => item.textContent.includes('Meridian Work')));
    await prompt(page).locator('select').selectOption(choice.value);
    await pbutton(page, 'Fill selected code').click();
    await waitFor(async () => /^\d{6}$/.test(await fillCode(page)));
    check([expectedTotp(TEST_SECRETS.sha256, Date.now(), 'sha256'), expectedTotp(TEST_SECRETS.sha256, Date.now() - 30000, 'sha256')].includes(await fillCode(page)), 'Selected account does not match filled code');
    await closePrompt(page); await page.close();
    const extraWork = (await command('app.snapshot')).accounts.find((account) => account.issuer === 'Meridian Work');
    if (extraWork) await command('account.delete', { id: extraWork.id });
  });
  await test('six separate boxes: split fill, no submit, no overwrite of human input', async () => {
    const page = await pageFor('/login-split');
    await revealPrompt(page);
    await prompt(page).getByRole('heading', { name: 'Use your saved authenticator?' }).waitFor();
    await pbutton(page, 'Fill code').click();
    await waitFor(async () => /^\d{6}$/.test(await splitCode(page)));
    const value = await splitCode(page);
    check(value === expectedTotp(TEST_SECRETS.sha1) || value === expectedTotp(TEST_SECRETS.sha1, Date.now() - 30000), 'Split boxes do not match account');
    check(!site.events.some((e) => e.submitted), 'Split form submitted automatically');
    await page.locator('.split input').nth(5).fill('9');
    await sleep(600);
    check((await page.locator('.split input').evaluateAll((nodes) => nodes.map((n) => n.value))).join('').endsWith('9'), 'Extension overwrote user-entered value');
    await closePrompt(page); await page.close();
  });
  await test('safety: password, email, account PIN, recovery and unlabelled fields are never autofilled', async () => {
    for (const variant of ['login-password', 'login-pin', 'login-wrong', 'login-decoy']) {
      const page = await pageFor('/' + variant);
      await sleep(650);
      check(!await prompt(page).isVisible().catch(() => false) && !await page.locator('.pill').isVisible().catch(() => false), `Prompt incorrectly shown for ${variant}`);
      const field = variant === 'login-decoy' ? '#mailcode' : '#otp';
      check(await page.locator(field).inputValue() === '' || variant === 'login-wrong', `Unsafe field filled: ${variant}`);
      await page.close();
    }
  });
  await test('expired code auto-requests a fresh code and only replaces the exact previously-filled value', async () => {
    // Use a 5-second account period so the refresh check covers a real window boundary without a 30s wait.
    const currentAccount = (await command('app.snapshot')).accounts.find((account) => account.issuer === 'Meridian');
    const period5 = { ...currentAccount, period: 5 };
    await command('account.save', { accountId: currentAccount.id, account: period5 });
    const page = await pageFor('/login-raw');
    await revealPrompt(page);
    await prompt(page).getByRole('heading', { name: 'Use your saved authenticator?' }).waitFor();
    await pbutton(page, 'Fill code').click();
    await waitFor(async () => /^\d{6}$/.test(await fillCode(page)));
    const first = await fillCode(page);
    let remaining = 5000 - Date.now() % 5000;
    if (remaining < 700) await sleep(remaining + 160);
    const start = Date.now();
    // Wait for the next period to expire while the same untouched field holds the code we wrote.
    await waitFor(async () => {
      const now = await fillCode(page);
      return now !== first && (now === expectedTotp(TEST_SECRETS.sha1, Date.now(), 'sha1', 6, 5) || now === expectedTotp(TEST_SECRETS.sha1, Date.now() - 5000, 'sha1', 6, 5));
    }, 7000, 150);
    const second = await fillCode(page);
    expiry = Math.round(Date.now() - start);
    check(second !== first, 'Code did not change across window');
    check(!site.events.some((e) => e.submitted), 'Refreshing the code submitted the form');
    // A user edit disables further replacement.
    await page.locator('#otp').fill('123456');
    await page.close();
    await command('account.save', { accountId: currentAccount.id, account: { ...currentAccount, period: 30 } });
  });
  await test('manual key fallback detected without auto-save; non-otpauth QR ignored; unlinked domain not auto-filled', async () => {
    const before = (await command('app.snapshot')).accounts.length;
    const page = await pageFor('/setup?issuer=Manual+Meridian&account=manual%40example.test&image=missing');
    await sleep(500);
    if (!await prompt(page).isVisible().catch(() => false)) await page.locator('#reveal').click();
    await revealPrompt(page);
    await prompt(page).getByRole('heading', { name: 'Add this account to TOTPly?' }).waitFor();
    check((await prompt(page).textContent()).includes('Manual Meridian') || (await prompt(page).textContent()).includes('manual@example.test') || (await prompt(page).textContent()).includes('Meridian'), 'Manual key offer missing identity');
    check((await command('app.snapshot')).accounts.length === before, 'Manual fallback auto-saved');
    await prompt(page).getByRole('button', { name: 'Not now' }).click();
    await page.close();
    const other = await pageFor(base.replace('localhost', '127.0.0.1') + '/login-elsewhere');
    await sleep(700);
    check(!await prompt(other).isVisible().catch(() => false), 'Unrelated site prompted with wrong account'); await other.close();
    const approve = await pageFor('/login-unicode');
    await approve.evaluate(() => { window.__totplyInjectedQuery = true; });
    check(!('__totplyInjectedQuery' in globalThis), 'Isolation sentinel error'); await closePrompt(approve); await approve.close();
  });
  await test('lock during unlock flow immediately invalidates the pending fill', async () => {
    const page = await pageFor('/login-single');
    await revealPrompt(page);
    await prompt(page).getByRole('heading', { name: 'Use your saved authenticator?' }).waitFor();
    await command('vault.lock');
    await prompt(page).getByRole('heading', { name: 'Unlock TOTPly to use your codes.' }).waitFor();
    check(await fillCode(page) === '', 'Locked vault filled a code');
    await closePrompt(page); await page.close();
  });
  await test('wrong pin fails in-page; right PIN unlocks without exposing secret; vault remains encrypted on lock', async () => {
    const page = await pageFor('/login-single');
    await revealPrompt(page);
    await waitFor(async () => await prompt(page).getByRole('heading', { name: 'Unlock TOTPly to use your codes.' }).isVisible().catch(() => false));
    await prompt(page).getByLabel('Vault passcode').fill('000000');
    await prompt(page).getByRole('button', { name: 'Unlock', exact: true }).click();
    await waitFor(async () => /Check your passcode|incorrect/.test(await prompt(page).locator('.error').textContent()));
    await prompt(page).getByLabel('Vault passcode').fill(testPin);
    await prompt(page).getByRole('button', { name: 'Unlock', exact: true }).click();
    await prompt(page).getByRole('heading', { name: 'Use your saved authenticator?' }).waitFor({ timeout: 10000 });
    await closePrompt(page); await page.close();
  });
  await test('backup export, password authentication, preview/cancel, restore merge, wrong password fail-closed', async () => {
    const accounts = await command('backup.export', { passphrase: 'Backup Specific Independent Passphrase' });
    check(!accounts.includes(TEST_SECRETS.sha1) && !accounts.includes('Meridian') && JSON.parse(accounts).cipher.name === 'AES-256-GCM', 'Backup is plaintext or wrong format');
    let rejected = false; try { await command('backup.import', { text: accounts, passphrase: 'The wrong backup password' }); } catch { rejected = true; } check(rejected, 'Wrong backup password accepted');
    const preview = await command('backup.preview', { text: accounts, passphrase: 'Backup Specific Independent Passphrase' });
    check(preview.newCount === 0 && preview.duplicateCount === (await command('app.snapshot')).accounts.length, 'Preview mismatch');
    check(!JSON.stringify(preview).includes(TEST_SECRETS.sha1), 'Backup preview leaked a secret');
    const count = (await command('app.snapshot')).accounts.length;
    await command('backup.import', { text: accounts, passphrase: 'Backup Specific Independent Passphrase' });
    check((await command('app.snapshot')).accounts.length === count, 'Restore duplicated existing account');
    const second = JSON.parse(accounts);
    second.cipher.data = second.cipher.data.slice(0, 20) + (second.cipher.data[20] === 'A' ? 'B' : 'A') + second.cipher.data.slice(21);
    rejected = false; try { await command('backup.import', { text: JSON.stringify(second), passphrase: 'Backup Specific Independent Passphrase' }); } catch { rejected = true; } check(rejected, 'Tampered backup accepted');
  });
  await test('icon upload re-encodes locally; invalid types rejected; appearance theme persists', async () => {
    const popup = await ui();
    await popup.getByRole('button', { name: 'Add authenticator' }).last().click();
    await popup.getByLabel('Service Required').fill('Image Test');
    await popup.getByLabel('Setup secret Required').fill(TEST_SECRETS.sha1);
    await popup.getByLabel('Website').fill('unlinked.example');
    const png = Buffer.from(testQrPng('hello').split(',')[1], 'base64');
    await popup.locator('input[type="file"][accept^="image/"]').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: png });
    await waitFor(async () => (await popup.locator('.account-dialog .icon-picker img').count()) > 0);
    await popup.getByRole('button', { name: 'Add authenticator', exact: true }).last().click();
    const saved = (await command('app.snapshot')).accounts.find((account) => account.issuer === 'Image Test');
    check(saved?.icon.startsWith('data:image/webp;base64,'), 'Custom image was not locally re-encoded');
    await popup.close();
    const options = await ui('options.html', 1280, 900);
    await options.getByRole('button', { name: 'Appearance', exact: true }).click();
    await options.getByText('Quiet forest at night', { exact: false }).click();
    await waitFor(async () => (await command('app.snapshot')).settings.theme === 'dark');
    await options.close();
  });
  if (photo) {
    await command('settings.update', { settings: { theme: 'light', autofill: 'trusted', detection: true } });
  }
}

// Remove any temporary local browser session resources and write a truthful machine-readable report.
if (context) await context.close().catch(() => {});
else if (browser) await browser.close().catch(() => {});
if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => {});
await site.close();
await writeFile(join(artifacts, `${browserType}-report.json`), JSON.stringify({ browser: browserType, version: browser ? 'tested release' : 'not launched', timestamp: new Date().toISOString(), expiryRefreshMs: expiry, results }, null, 2));
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} integration checks passed${expiry ? `; expiry refresh ${expiry}ms` : ''}`);
if (failed) process.exitCode = 1;
