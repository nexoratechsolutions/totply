/** RFC 4648 base32. Secrets are handled as bytes, never as numbers or BigInts. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charCodeAt(i)] = i;

export function decodeBase32(input) {
  if (typeof input !== 'string') throw new TypeError('The secret must be text.');
  let text = input.replace(/[\s-]+/g, '').toUpperCase();
  if (text.length > 2048) throw new Error('The secret is too long.');
  // Padding is accepted at the end only; unpadded keys are widely used.
  text = text.replace(/=+$/, '');
  if (!text.length || /=/.test(text)) throw new Error('The secret is not valid base32.');
  const bytes = new Uint8Array(Math.floor((text.length * 5) / 8));
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const value = code < 128 ? LOOKUP[code] : 255;
    if (value === 255) {
      bytes.fill(0);
      throw new Error('The secret is not valid base32.');
    }
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[offset++] = (buffer >>> bits) & 255;
      buffer &= (1 << bits) - 1;
    }
  }
  // Non-zero padding bits would let two different strings decode to one key.
  if (buffer !== 0) {
    bytes.fill(0);
    throw new Error('The secret is not valid base32.');
  }
  if (offset === 0) {
    bytes.fill(0);
    throw new Error('The secret is not valid base32.');
  }
  return bytes;
}

export function encodeBase32(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected bytes.');
  let result = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += ALPHABET[(buffer >>> bits) & 31];
      buffer &= (1 << bits) - 1;
    }
  }
  if (bits) result += ALPHABET[(buffer << (5 - bits)) & 31];
  return result;
}

/** Returns canonical, ungrouped uppercase base32 or throws. */
export function canonicalBase32(input) {
  const bytes = decodeBase32(input);
  try {
    return encodeBase32(bytes);
  } finally {
    bytes.fill(0);
  }
}
