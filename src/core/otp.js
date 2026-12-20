import { decodeBase32 } from './base32.js';

export const HASH_ALGORITHMS = Object.freeze({
  SHA1: 'SHA-1',
  SHA256: 'SHA-256',
  SHA512: 'SHA-512',
});
export const DEFAULT_OTP = Object.freeze({ algorithm: 'SHA1', digits: 6, period: 30 });
export const MAX_PERIOD = 300;
export const MIN_PERIOD = 5;

export function validateOtpParameters({ algorithm = 'SHA1', digits = 6, period = 30 } = {}) {
  const normalizedAlgorithm = typeof algorithm === 'string' ? algorithm.toUpperCase().replace('-', '') : '';
  if (!Object.hasOwn(HASH_ALGORITHMS, normalizedAlgorithm)) throw new Error('Unsupported TOTP algorithm.');
  if (digits !== 6 && digits !== 8) throw new Error('TOTP codes must have six or eight digits.');
  if (!Number.isInteger(period) || period < MIN_PERIOD || period > MAX_PERIOD) {
    throw new Error(`TOTP period must be a whole number from ${MIN_PERIOD} to ${MAX_PERIOD} seconds.`);
  }
  return { algorithm: normalizedAlgorithm, digits, period };
}

/** RFC 4226 / RFC 6238 HOTP. The counter is an unsigned 64-bit integer. */
export async function hotp(secret, counter, { algorithm = 'SHA1', digits = 6 } = {}) {
  const params = validateOtpParameters({ algorithm, digits, period: 30 });
  if (!(secret instanceof Uint8Array) || !secret.length) throw new TypeError('A non-empty key is required.');
  if (typeof counter !== 'bigint' || counter < 0n || counter > 0xffffffffffffffffn) throw new RangeError('Invalid OTP counter.');
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: { name: HASH_ALGORITHMS[params.algorithm] } }, false, ['sign']);
  const message = new Uint8Array(8);
  let moving = counter;
  for (let i = 7; i >= 0; i--) {
    message[i] = Number(moving & 0xffn);
    moving >>= 8n;
  }
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = digest[digest.length - 1] & 0x0f;
  // Masking the sign bit keeps this a positive 31-bit integer.
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 10 ** params.digits).padStart(params.digits, '0');
}

/**
 * Generate a code from an authenticated, already-validated account record.
 * The code and expiration are returned only to the background's own callers.
 */
export async function generateTotp(account, timestamp = Date.now()) {
  if (!account || typeof account.secret !== 'string') throw new TypeError('Missing authenticator secret.');
  const params = validateOtpParameters(account);
  if (!Number.isFinite(timestamp) || timestamp < 0) throw new RangeError('Invalid timestamp.');
  const secret = decodeBase32(account.secret);
  try {
    const periodMs = params.period * 1000;
    const counter = BigInt(Math.floor(timestamp / periodMs));
    const code = await hotp(secret, counter, params);
    const expiresAt = (Number(counter) + 1) * periodMs;
    return { code, expiresAt, remainingMs: Math.max(0, expiresAt - timestamp), periodMs };
  } finally {
    secret.fill(0);
  }
}
