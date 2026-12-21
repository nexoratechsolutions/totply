import { describe, test, expect } from 'bun:test';
import { canonicalBase32, decodeBase32, encodeBase32 } from '../../src/core/base32.js';
import { generateTotp, hotp, validateOtpParameters } from '../../src/core/otp.js';
import { parseOtpauthUri, buildOtpauthUri } from '../../src/core/otpauth.js';
import { isEligibleUrl, isSecurePage, isValidSite, matchesSite, siteFromInput, siteFromUrl } from '../../src/core/domains.js';
import { normalizeSettings, normalizeAccountInput, cleanBackupAccounts, newVault, restoreAccounts, toPublicAccount } from '../../src/core/model.js';
import {
  createVault, unlockVault, sealVault, openVaultWithRawKey, deriveVaultMaterial, VaultError,
  validateCredential, bytesToBase64, base64ToBytes, DEFAULT_ITERATIONS, randomBytes,
} from '../../src/crypto/webcrypto.js';
import { encryptBackup, decryptBackup } from '../../src/crypto/backup.js';
import { isExtensionPageSender } from '../../src/shared/protocol.js';

const encoder = new TextEncoder();
const ascii = (text) => encoder.encode(text);
const FAST = 10_000;
const password = 'correct horse battery staple';
const payload = { schema: 1, accounts: [{ issuer: 'Example', secret: 'JBSWY3DPEHPK3PXP' }], note: 'local only' };

describe('Base32 (RFC 4648)', () => {
  test('decodes RFC vectors and ignores presentation spacing/case', () => {
    expect([...decodeBase32('MY======')]).toEqual([102]);
    expect([...decodeBase32('MZXQ====')]).toEqual([102, 111]);
    expect([...decodeBase32('mzxw6===')]).toEqual([102, 111, 111]);
    expect([...decodeBase32('  mzxw 6ytb oi=====')]).toEqual([102, 111, 111, 98, 97, 114]);
    expect(canonicalBase32('jbsw y3dp ehpk 3pxp')).toBe('JBSWY3DPEHPK3PXP');
    expect(encodeBase32(ascii('foobar'))).toBe('MZXW6YTBOI');
    for (let size = 1; size < 90; size++) {
      const bytes = randomBytes(size);
      expect([...decodeBase32(encodeBase32(bytes))]).toEqual([...bytes]);
    }
  });
  test('rejects invalid alphabets, misplaced padding and non-canonical trailing bits', () => {
    for (const bad of ['', 'A=======', 'MY==MZXQ', 'MYZXW6=!', 'M1======', 'A', 'M7======', null, 42]) expect(() => decodeBase32(bad)).toThrow();
  });
});

/** RFC 6238 Appendix B. Seeds are the ASCII strings listed in the specification. */
describe('TOTP (RFC 6238) and HOTP (RFC 4226)', () => {
  const cases = [
    ['SHA1', '12345678901234567890', ['94287082', '07081804', '14050471', '89005924', '69279037', '65353130']],
    ['SHA256', '12345678901234567890123456789012', ['46119246', '68084774', '67062674', '91819424', '90698825', '77737706']],
    ['SHA512', '1234567890123456789012345678901234567890123456789012345678901234', ['90693936', '25091201', '99943326', '93441116', '38618901', '47863826']],
  ];
  const times = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000];
  for (const [algorithm, seed, expected] of cases) {
    test(`${algorithm}: all six RFC timestamps at eight digits`, async () => {
      const secret = encodeBase32(ascii(seed));
      for (let i = 0; i < times.length; i++) {
        const result = await generateTotp({ secret, algorithm, digits: 8, period: 30 }, times[i] * 1000);
        expect(result.code).toBe(expected[i]);
        expect(result.code.length).toBe(8);
        expect(result.expiresAt).toBe((Math.floor(times[i] / 30) + 1) * 30_000);
        expect(result.remainingMs).toBe(Math.max(0, result.expiresAt - times[i] * 1000));
      }
    });
  }
  test('HOTP RFC 4226 test values', async () => {
    const secret = ascii('12345678901234567890');
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    for (let count = 0; count < 10; count++) expect(await hotp(secret, BigInt(count))).toBe(expected[count]);
  });
  test('six and eight digits and non-default periods', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect((await generateTotp({ secret }, 59_000)).code).toBe('287082');
    expect((await generateTotp({ secret, digits: 8 }, 59_000)).code).toBe('94287082');
    expect((await generateTotp({ secret, period: 60 }, 59_000)).remainingMs).toBe(1000);
    expect((await generateTotp({ secret, period: 60 }, 60_000)).code).toBe('287082');
    expect(await hotp(decodeBase32(secret), 2n, { digits: 8 })).toMatch(/^\d{8}$/);
    expect((await generateTotp({ secret }, 59_999)).expiresAt).toBe(60_000);
    expect((await generateTotp({ secret }, 60_000)).code).toBe((await generateTotp({ secret }, 89_999)).code);
  });
  test('invalid parameters are rejected at both validation and generation boundaries', async () => {
    for (const bad of [{ digits: 7 }, { digits: '6' }, { period: 0 }, { period: 301 }, { period: 30.5 }, { algorithm: 'MD5' }, { algorithm: '__proto__' }]) {
      expect(() => validateOtpParameters(bad)).toThrow();
      await expect(generateTotp({ secret: 'JBSWY3DPEHPK3PXP', ...bad }, 0)).rejects.toThrow();
    }
    await expect(hotp(new Uint8Array([1]), -1n)).rejects.toThrow();
    await expect(generateTotp(null)).rejects.toThrow();
  });
});

describe('otpauth URI parsing', () => {
  const key = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  test('parses issuer, percent-encoded label and optional RFC parameters', () => {
    const parsed = parseOtpauthUri(`otpauth://totp/Example%20Co:alice%20%2B%20bob?secret=${key.toLowerCase()}&issuer=Example%20Co&algorithm=sha512&digits=8&period=60&image=https://tracker.invalid/x`);
    expect(parsed).toEqual({ issuer: 'Example Co', accountName: 'alice + bob', secret: key, algorithm: 'SHA512', digits: 8, period: 60 });
    expect(buildOtpauthUri(parsed)).toBe(`otpauth://totp/Example%20Co%3Aalice%20%2B%20bob?secret=${key}&issuer=Example+Co&algorithm=SHA512&digits=8&period=60`);
  });
  test('uses only label identity when issuer is absent; strips control characters', () => {
    expect(parseOtpauthUri(` otpauth://totp/alice%40example.com?secret=${key} `)).toMatchObject({ issuer: 'alice@example.com', accountName: 'alice@example.com', algorithm: 'SHA1', digits: 6, period: 30 });
    expect(parseOtpauthUri(`otpauth://totp/foo?secret=${key}`).issuer).toBe('foo');
    expect(parseOtpauthUri(`otpauth://totp/a%0D%0Ab?secret=${key}`).accountName).toBe('ab');
  });
  test('rejects HOTP, other schemes, missing/short secrets and bad encodings', () => {
    for (const uri of [`otpauth://hotp/x?secret=${key}`, `https://example.com/?secret=${key}`, 'otpauth://totp/x?secret=SHORT', 'otpauth://totp/%ZZ?secret=' + key, `otpauth://totp/x?secret=${key}&digits=7`, `otpauth://totp/x?secret=${key}&period=5.5`, `otpauth://totp/x?secret=${key}&algorithm=MD5`, '', null, 'x'.repeat(4097)]) expect(() => parseOtpauthUri(uri)).toThrow();
  });
});

describe('domain matching and privilege boundaries', () => {
  test('canonical registrable domains match only exact roots', () => {
    expect(siteFromUrl('https://accounts.example.com:8443/login?q=1')).toEqual({ site: 'example.com', host: 'accounts.example.com' });
    expect(siteFromUrl('https://signin.example.co.uk/')).toEqual({ site: 'example.co.uk', host: 'signin.example.co.uk' });
    expect(siteFromUrl('https://example.com/')).toEqual({ site: 'example.com', host: 'example.com' });
    expect(matchesSite('example.com', 'example.com')).toBe(true);
    for (const decoy of ['example.com.evil.test', 'notexample.com', 'badexample.com', 'example.com.evil']) expect(matchesSite(siteFromUrl(`https://${decoy}`)?.site, 'example.com')).toBe(false);
  });
  test('https and loopback http only; rejects embedded credentials and lookalike loopbacks', () => {
    expect(isEligibleUrl('https://login.example.com/x')).toBe(true);
    expect(isEligibleUrl('http://localhost:8080/x')).toBe(true);
    expect(isEligibleUrl('http://127.0.0.1:8080/')).toBe(true);
    expect(isEligibleUrl('http://example.com/')).toBe(true); // permission grant only; content activation is stricter
    expect(isSecurePage('http://example.com/')).toBe(false);
    expect(isSecurePage('https://example.com/')).toBe(true);
    expect(isSecurePage('http://localhost:8080/')).toBe(true);
    for (const uri of ['javascript:alert(1)', 'data:text/html,test', 'file:///etc/passwd', 'chrome://extensions', 'ftp://localhost', 'not a url', 'https://good.test@evil.test']) expect(isEligibleUrl(uri)).toBe(false);
    expect(isSecurePage('http://127.0.0.1.evil.test/')).toBe(false);
    expect(isValidSite('*.example.com')).toBe(false);
    expect(siteFromInput('https://example.com')).toBe(null);
    expect(siteFromInput('EXAMPLE.com')).toBe('example.com');
    // Loopback ports are separate local apps; non-loopback sites ignore ports and reject them as bound sites.
    expect(siteFromUrl('http://localhost:8080/x')).toEqual({ site: 'localhost:8080', host: 'localhost' });
    expect(siteFromUrl('http://127.0.0.1:8080/')).toEqual({ site: '127.0.0.1:8080', host: '127.0.0.1' });
    expect(siteFromUrl('https://localhost/')).toEqual({ site: 'localhost', host: 'localhost' });
    expect(siteFromInput('localhost:8080')).toBe('localhost:8080');
    expect(siteFromInput('example.com:8443')).toBe('example.com');
    expect(isValidSite('localhost:8080')).toBe(true);
    expect(isValidSite('example.com:8443')).toBe(false);
  });
});

describe('vault crypto: AES-256-GCM + PBKDF2-SHA-256', () => {
  test('PBKDF2-HMAC-SHA-256 test vector (RFC 7914 / standard vector)', async () => {
    const base = await crypto.subtle.importKey('raw', ascii('password'), 'PBKDF2', false, ['deriveBits']);
    const expected = '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b';
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: ascii('salt'), iterations: 1 }, base, 256);
    expect([...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, '0')).join('')).toBe(expected);
  });
  test('default work factor is 600,000 iterations; salt is 256-bit random and nonce 96-bit', async () => {
    expect(DEFAULT_ITERATIONS).toBe(600000);
    const first = await createVault(payload, password);
    const second = await createVault(payload, password);
    expect(first.record.kdf.iterations).toBe(DEFAULT_ITERATIONS);
    expect(base64ToBytes(first.record.kdf.salt).length).toBe(32);
    expect(base64ToBytes(first.record.cipher.iv).length).toBe(12);
    expect(first.record.format).toBe('totply-vault');
    expect(first.record.cipher.name).toBe('AES-256-GCM');
    expect(first.record.kdf.salt).not.toBe(second.record.kdf.salt);
    expect(first.record.cipher.iv).not.toBe(second.record.cipher.iv);
    expect(first.record.cipher.data).not.toBe(second.record.cipher.data);
    first.rawKey.fill(0); second.rawKey.fill(0);
  });
  test('round trips unicode and returns no plaintext in the record', async () => {
    const value = { ...payload, note: '秘密 🔐 café' };
    const sealed = await createVault(value, password, { iterations: FAST });
    expect(JSON.stringify(sealed.record)).not.toContain('JBSWY3DPEHPK3PXP');
    expect(JSON.stringify(sealed.record)).not.toContain('Example');
    expect(JSON.stringify(sealed.record)).not.toContain('secret');
    const opened = await unlockVault(sealed.record, password);
    expect(opened.payload).toEqual(value);
    sealed.rawKey.fill(0); opened.rawKey.fill(0);
  });
  test('raw keys are 256-bit and non-extractable', async () => {
    const sealed = await createVault(payload, password, { iterations: FAST });
    expect(sealed.rawKey.length).toBe(32);
    expect(sealed.key.extractable).toBe(false);
    const opened = await openVaultWithRawKey(sealed.record, sealed.rawKey);
    expect(opened.payload).toEqual(payload);
    sealed.rawKey.fill(0);
  });
  test('wrong password and tampered header, IV, ciphertext, auth tag all fail closed', async () => {
    const sealed = await createVault(payload, password, { iterations: FAST });
    for (const credential of ['wrong password entirely', password + ' ']) await expect(unlockVault(sealed.record, credential)).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' });
    for (const credential of ['', null]) await expect(unlockVault(sealed.record, credential)).rejects.toBeInstanceOf(VaultError);
    const changed = (transform) => { const r = structuredClone(sealed.record); transform(r); return r; };
    const mutateB64 = (original, offset) => { const b = base64ToBytes(original); b[offset < 0 ? b.length + offset : offset] ^= 0x01; return bytesToBase64(b); };
    const attacks = [
      changed((r) => { r.kdf.iterations = FAST + 1; }),
      changed((r) => { r.kdf.salt = mutateB64(r.kdf.salt, 0); }),
      changed((r) => { r.cipher.iv = mutateB64(r.cipher.iv, -1); }),
      changed((r) => { r.cipher.data = mutateB64(r.cipher.data, 0); }),
      changed((r) => { r.cipher.data = mutateB64(r.cipher.data, 19); }),
      changed((r) => { r.cipher.data = mutateB64(r.cipher.data, -1); }),
      changed((r) => { r.cipher.data = r.cipher.data.slice(0, -4) + 'AAAA'; }),
      changed((r) => { r.version = 2; }),
      null,
    ];
    for (const attack of attacks) await expect(unlockVault(attack, password)).rejects.toBeInstanceOf(VaultError);
    sealed.rawKey.fill(0);
  });
  test('sealing after an edit uses a fresh nonce and never mutates the prior record', async () => {
    const sealed = await createVault(payload, password, { iterations: FAST });
    const before = structuredClone(sealed.record);
    const edited = { ...payload, accounts: [] };
    const next = await sealVault(sealed.record, sealed.key, edited);
    expect(sealed.record).toEqual(before);
    expect(next.cipher.iv).not.toBe(sealed.record.cipher.iv);
    expect(next.kdf).toEqual(sealed.record.kdf);
    expect((await unlockVault(sealed.record, password)).payload).toEqual(payload);
    expect((await unlockVault(next, password)).payload).toEqual(edited);
    sealed.rawKey.fill(0);
  });
  test('KDF accepts no weak factor, malformed salt or invalid credential type', async () => {
    expect(validateCredential('12345678', 'pin')).toBe('pin');
    expect(validateCredential(password, 'password')).toBe('password');
    for (const bad of ['12345', '1234567890123', 'abcdef', '1234 567']) expect(() => validateCredential(bad, 'pin')).toThrow(VaultError);
    for (const bad of ['short', ' '.repeat(12), 'a'.repeat(257), null]) expect(() => validateCredential(bad, 'password')).toThrow();
    await expect(deriveVaultMaterial(password, randomBytes(32), 100)).rejects.toThrow(VaultError);
    await expect(createVault(payload, password, { iterations: 99 })).rejects.toThrow(VaultError);
    const sealed = await createVault(payload, password, { iterations: FAST });
    for (const kdf of [{ ...sealed.record.kdf, iterations: 1e9 }, { ...sealed.record.kdf, salt: 'AAAA' }, { ...sealed.record.kdf, name: 'scrypt' }]) {
      await expect(unlockVault({ ...sealed.record, kdf }, password)).rejects.toBeInstanceOf(VaultError);
    }
    sealed.rawKey.fill(0);
  });
});

describe('encrypted backups', () => {
  const accounts = [{ id: 'account-1', issuer: 'Acme', accountName: 'alice', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30, site: 'acme.example', notes: 'n', icon: '', favorite: true, createdAt: new Date(0).toISOString() }];
  test('only ciphertext is exported; round trips the accounts', async () => {
    const backup = await encryptBackup(accounts, 'backup-only passphrase', { iterations: FAST });
    const serialized = JSON.stringify(backup);
    expect(serialized).not.toContain(accounts[0].secret);
    expect(serialized).not.toContain('Acme');
    expect(backup.kdf.salt).not.toBe((await encryptBackup(accounts, 'backup-only passphrase', { iterations: FAST })).kdf.salt);
    expect((await decryptBackup(serialized, 'backup-only passphrase')).accounts).toEqual(accounts);
  });
  test('rejects a wrong backup password, modified metadata or payload, plaintext JSON and malformed envelopes', async () => {
    const backup = await encryptBackup(accounts, 'backup-only passphrase', { iterations: FAST });
    await expect(decryptBackup(backup, 'incorrect passphrase')).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' });
    const mod = structuredClone(backup); mod.createdAt = new Date(7).toISOString();
    await expect(decryptBackup(mod, 'backup-only passphrase')).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' });
    for (const val of ['', '{}', '{"accounts":[]}', 'not JSON', '['.repeat(13_000_000), { ...backup, version: 99 }, { ...backup, cipher: {} }]) await expect(decryptBackup(val, 'backup-only passphrase')).rejects.toThrow();
  });
});

describe('account normalization and restore', () => {
  const inventory = [{ id: 'account-1', issuer: 'Acme', accountName: 'alice', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30, site: 'acme.example', notes: 'n', icon: '', favorite: true, createdAt: new Date(0).toISOString() }];
  const raw = { issuer: ' GitHub ', accountName: 'octo\ncat', algorithm: 'sha256', digits: 8, period: 45, secret: 'jbsw y3dp ehpk 3pxp', site: 'github.com', notes: ' primary ', icon: '' };
  test('normalizes fields and strips control characters', () => {
    expect(normalizeAccountInput(raw)).toEqual({ issuer: 'GitHub', accountName: 'octo cat', algorithm: 'SHA256', digits: 8, period: 45, secret: 'JBSWY3DPEHPK3PXP', site: 'github.com', notes: 'primary', icon: '' });
    expect(() => normalizeAccountInput({ ...raw, issuer: '  ' })).toThrow();
    expect(() => normalizeAccountInput({ ...raw, secret: 'invalid' })).toThrow();
    expect(() => normalizeAccountInput({ ...raw, secret: 'short' })).toThrow();
    expect(() => normalizeAccountInput({ ...raw, site: 'javascript' })).toThrow();
    expect(normalizeAccountInput({ ...raw, site: 'example.com' }).site).toBe('example.com');
    expect(normalizeAccountInput({ ...raw, site: 'www.github.com' }).site).toBe('github.com');
    expect(() => normalizeAccountInput({ ...raw, period: 4 })).toThrow();
    expect(() => normalizeAccountInput({ ...raw, icon: 'data:image/svg+xml;base64,PHN2Zw==' })).toThrow();
  });
  test('public accounts never contain the secret', () => {
    const output = toPublicAccount({ ...normalizeAccountInput(raw), id: 'id', favorite: true, icon: '' });
    expect(output.secret).toBeUndefined();
    expect(JSON.stringify(output)).not.toContain('JBSWY3DPEHPK3PXP');
  });
  test('settings whitelist prevents secret injection and rejects unsafe timing', () => {
    const settings = normalizeSettings({ autoLockMs: 0, detection: true, lockMode: 'pin', trustedPin: true, eval: 'x', autofill: 'trusted' });
    expect(settings.autoLockMs).toBe(300000);
    expect(settings.lockMode).toBe('password');
    expect(settings.detection).toBe(true);
    expect(settings.eval).toBeUndefined();
    const state = newVault(password, { settings: { autoLockMs: 604800000 } });
    expect(state.payload.settings.autoLockMs).toBe(604800000);
    expect(state.payload.pendingDrafts).toEqual([]);
    expect(Object.hasOwn(state.payload, 'secret')).toBe(false);
  });
  test('restore skips duplicates, preserves ids for unique rows and aborts on overflow', () => {
    const normalized = cleanBackupAccounts([inventory[0]]);
    const merged = restoreAccounts({ accounts: [inventory[0]] }, normalized);
    expect(merged.added).toBe(0); expect(merged.skipped).toBe(1);
    const added = restoreAccounts({ accounts: [{ ...inventory[0], id: 'duplicate-id', accountName: 'other' }] }, normalized);
    expect(added.added).toBe(1); expect(added.payload.accounts[1].id).not.toBe(inventory[0].id);
    const many = Array.from({ length: 401 }, (_, i) => ({ ...inventory[0], id: `x${i}`, accountName: `a${i}` }));
    expect(() => restoreAccounts({ accounts: [] }, many, { preferNewVault: true })).toThrow(VaultError);
  });
});

describe('Extension page sender policy', () => {
  const base = 'moz-extension://abc123/';
  const meta = { extensionId: 'totply@nexoratech.solutions', extensionBase: base };
  test('accepts extension pages in tabs and Firefox toolbar popups (frameId null)', () => {
    expect(isExtensionPageSender({ id: meta.extensionId, frameId: 0, url: `${base}popup.html` }, meta)).toBe(true);
    expect(isExtensionPageSender({ id: meta.extensionId, frameId: null, url: `${base}popup.html` }, meta)).toBe(true);
    expect(isExtensionPageSender({ id: meta.extensionId, frameId: undefined, url: `${base}options.html` }, meta)).toBe(true);
  });
  test('rejects iframes, content scripts, other origins and other extensions', () => {
    expect(isExtensionPageSender({ id: meta.extensionId, frameId: 3, url: `${base}popup.html` }, meta)).toBe(false);
    expect(isExtensionPageSender({ id: meta.extensionId, frameId: 0, url: 'https://example.test/login' }, meta)).toBe(false);
    expect(isExtensionPageSender({ id: 'other@extension', frameId: 0, url: `${base}popup.html` }, meta)).toBe(false);
    expect(isExtensionPageSender({ id: meta.extensionId, frameId: 0, url: 'moz-extension://999/options.html' }, meta)).toBe(false);
    expect(isExtensionPageSender(null, meta)).toBe(false);
  });
});
