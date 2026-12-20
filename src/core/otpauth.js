import { canonicalBase32 } from './base32.js';
import { DEFAULT_OTP, validateOtpParameters } from './otp.js';

const MAX_URI_LENGTH = 4096;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

function cleanText(value, limit) {
  return String(value ?? '').normalize('NFC').replace(CONTROL_CHARACTERS, '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function decodeLabel(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error('The otpauth label is not valid URL encoding.');
  }
}

/** Parse a TOTP Key URI. Never returns the original query string or any raw input. */
export function parseOtpauthUri(input, defaults = DEFAULT_OTP) {
  if (typeof input !== 'string' || !input.trim() || input.length > MAX_URI_LENGTH) throw new Error('Not a supported authenticator URI.');
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('Not a supported authenticator URI.');
  }
  if (url.protocol !== 'otpauth:' || url.hostname.toLowerCase() !== 'totp') {
    throw new Error('Only time-based (TOTP) authenticator setups are supported.');
  }
  const label = decodeLabel(url.pathname.replace(/^\/+/, ''));
  if (!label || label.length > 400) throw new Error('The authenticator label is missing or too long.');
  const colon = label.indexOf(':');
  const prefix = colon >= 0 ? cleanText(label.slice(0, colon), 80) : '';
  const accountName = cleanText(colon >= 0 ? label.slice(colon + 1) : label, 120);
  const params = url.searchParams;
  const secret = canonicalBase32(params.get('secret') ?? '');
  if (secret.length < 16) throw new Error('The authenticator secret is too short.');
  const defaultsChecked = validateOtpParameters(defaults);
  const algorithm = (params.get('algorithm') || defaultsChecked.algorithm).toUpperCase().replace('-', '');
  const digitsText = params.get('digits');
  const periodText = params.get('period');
  if ((digitsText !== null && !/^\d+$/.test(digitsText)) || (periodText !== null && !/^\d+$/.test(periodText))) {
    throw new Error('The authenticator parameters are not valid.');
  }
  const digits = digitsText === null ? defaultsChecked.digits : Number(digitsText);
  const period = periodText === null ? defaultsChecked.period : Number(periodText);
  const algorithmChecked = validateOtpParameters({ algorithm, digits, period });
  return {
    issuer: cleanText(params.get('issuer') || prefix || accountName, 80),
    accountName,
    secret,
    ...algorithmChecked,
  };
}

export function buildOtpauthUri({ issuer, accountName = '', secret, algorithm = 'SHA1', digits = 6, period = 30 }) {
  const params = validateOtpParameters({ algorithm, digits, period });
  const key = canonicalBase32(secret);
  const label = accountName ? `${issuer}:${accountName}` : issuer;
  const query = new URLSearchParams({ secret: key, issuer });
  if (params.algorithm !== 'SHA1') query.set('algorithm', params.algorithm);
  if (params.digits !== 6) query.set('digits', String(params.digits));
  if (params.period !== 30) query.set('period', String(params.period));
  return `otpauth://totp/${encodeURIComponent(label)}?${query.toString()}`;
}
