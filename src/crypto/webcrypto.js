const encoder = new TextEncoder();

export const VAULT_VERSION = 1;
export const DEFAULT_ITERATIONS = 600_000;
export const MIN_ITERATIONS = 10_000;
export const MAX_ITERATIONS = 5_000_000;
export const CREDENTIAL_TYPES = Object.freeze(['password', 'pin']);

export class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
  }
}

export function randomBytes(length) {
  if (!Number.isInteger(length) || length < 1 || length > 65536) throw new RangeError('Invalid random byte count.');
  return crypto.getRandomValues(new Uint8Array(length));
}

export function bytesToBase64(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function base64ToBytes(value) {
  if (typeof value !== 'string' || value.length > 16_000_000 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new VaultError('INVALID_FORMAT', 'The encrypted data is damaged.');
  }
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new VaultError('INVALID_FORMAT', 'The encrypted data is damaged.');
  }
}

export function utf8Encode(text) {
  return encoder.encode(text);
}

export function parseEncryptedPayload(bytes) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new VaultError('INVALID_CREDENTIAL', 'The passphrase is incorrect or the encrypted data is damaged.');
  }
}

export function validateCredential(credential, type = 'password') {
  if (!CREDENTIAL_TYPES.includes(type)) throw new VaultError('WEAK_CREDENTIAL', 'Choose a PIN or master password.');
  if (typeof credential !== 'string') throw new VaultError('WEAK_CREDENTIAL', 'Enter your PIN or master password.');
  if (type === 'pin') {
    if (!/^\d{6,12}$/.test(credential)) throw new VaultError('WEAK_CREDENTIAL', 'A PIN must contain 6 to 12 digits.');
  } else if (credential.length < 12 || credential.length > 256 || !credential.trim()) {
    throw new VaultError('WEAK_CREDENTIAL', 'Use a master password of at least 12 characters.');
  }
  return type;
}

export function validateKdfParams(kdf) {
  if (!kdf || kdf.name !== 'PBKDF2-SHA-256' || !Number.isInteger(kdf.iterations) || kdf.iterations < MIN_ITERATIONS || kdf.iterations > MAX_ITERATIONS || typeof kdf.salt !== 'string') {
    throw new VaultError('INVALID_FORMAT', 'The encrypted data uses an unsupported format.');
  }
  const salt = base64ToBytes(kdf.salt);
  if (salt.length < 16 || salt.length > 64) throw new VaultError('INVALID_FORMAT', 'The encrypted data is damaged.');
  return salt;
}

function vaultAad(kdf) {
  return encoder.encode(`totply:vault:v${VAULT_VERSION}|PBKDF2-SHA-256|${kdf.iterations}|${kdf.salt}`);
}

/** Derive 256 bits with PBKDF2-HMAC-SHA-256 and import a non-extractable AES-GCM key. */
export async function deriveVaultMaterial(credential, salt, iterations) {
  if (typeof credential !== 'string' || !credential.length || credential.length > 256 || !(salt instanceof Uint8Array) || salt.length < 16 || salt.length > 64 || !Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new VaultError('INVALID_FORMAT', 'The encrypted data uses an unsupported format.');
  }
  const password = utf8Encode(credential);
  try {
    const base = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
    const rawKey = new Uint8Array(bits);
    try {
      return { key: await importVaultKey(rawKey), rawKey };
    } catch (error) {
      rawKey.fill(0);
      throw error;
    }
  } finally {
    password.fill(0);
  }
}

export async function importVaultKey(rawKey) {
  const bytes = rawKey instanceof Uint8Array ? rawKey : new Uint8Array(rawKey);
  if (bytes.length !== 32) throw new VaultError('INVALID_FORMAT', 'The vault key is damaged.');
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptBytes(bytes, key, iv, aad) {
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, bytes));
}

async function decryptBytes(bytes, key, iv, aad) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, bytes));
}

/** Encrypt a new vault under a freshly salted PBKDF2 key. */
export async function createVault(payload, credential, { iterations = DEFAULT_ITERATIONS, type = 'password' } = {}) {
  validateCredential(credential, type);
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) throw new VaultError('INVALID_FORMAT', 'Unsupported key derivation strength.');
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const kdf = { name: 'PBKDF2-SHA-256', iterations, salt: bytesToBase64(salt) };
  const material = await deriveVaultMaterial(credential, salt, iterations);
  try {
    const plaintext = encoder.encode(JSON.stringify(payload));
    let ciphertext;
    try {
      ciphertext = await encryptBytes(plaintext, material.key, iv, vaultAad(kdf));
    } finally {
      plaintext.fill(0);
    }
    return {
      record: {
        format: 'totply-vault',
        version: VAULT_VERSION,
        kdf,
        cipher: { name: 'AES-256-GCM', iv: bytesToBase64(iv), data: bytesToBase64(ciphertext) },
        updatedAt: new Date().toISOString(),
      },
      ...material,
    };
  } catch (error) {
    material.rawKey.fill(0);
    throw error;
  }
}

/** Decrypt and authenticate a vault. AES-GCM authentication fails closed. */
export async function unlockVault(record, credential) {
  if (!record || typeof record !== 'object' || record.format !== 'totply-vault' || record.version !== VAULT_VERSION || !record.cipher || record.cipher.name !== 'AES-256-GCM' || typeof record.cipher.iv !== 'string' || typeof record.cipher.data !== 'string') {
    throw new VaultError('INVALID_FORMAT', 'This is not a supported TOTPly vault.');
  }
  const salt = validateKdfParams(record.kdf);
  const iv = base64ToBytes(record.cipher.iv);
  const ciphertext = base64ToBytes(record.cipher.data);
  if (iv.length !== 12 || ciphertext.length < 17) throw new VaultError('INVALID_FORMAT', 'The encrypted data is damaged.');
  const material = await deriveVaultMaterial(credential, salt, record.kdf.iterations);
  try {
    let plaintext;
    try {
      plaintext = await decryptBytes(ciphertext, material.key, iv, vaultAad(record.kdf));
    } catch {
      throw new VaultError('INVALID_CREDENTIAL', 'Could not unlock. Check your passcode or restore an encrypted backup.');
    }
    try {
      const payload = parseEncryptedPayload(plaintext);
      return { payload, ...material };
    } finally {
      plaintext.fill(0);
    }
  } catch (error) {
    if (error.code !== 'INVALID_CREDENTIAL') {
      material.rawKey.fill(0);
      throw new VaultError('INVALID_CREDENTIAL', 'Could not unlock. Check your passcode or restore an encrypted backup.');
    }
    material.rawKey.fill(0);
    throw error;
  }
}

/** Re-encrypt an unlocked vault with a fresh random 96-bit GCM nonce for every save. */
export async function sealVault(record, key, payload) {
  if (!record?.kdf || typeof record.kdf.salt !== 'string') throw new VaultError('INVALID_FORMAT', 'The vault is missing its encryption parameters.');
  validateKdfParams(record.kdf);
  const iv = randomBytes(12);
  const plaintext = encoder.encode(JSON.stringify(payload));
  let ciphertext;
  try {
    ciphertext = await encryptBytes(plaintext, key, iv, vaultAad(record.kdf));
  } finally {
    plaintext.fill(0);
  }
  return {
    format: 'totply-vault',
    version: VAULT_VERSION,
    kdf: { ...record.kdf },
    cipher: { name: 'AES-256-GCM', iv: bytesToBase64(iv), data: bytesToBase64(ciphertext) },
    updatedAt: new Date().toISOString(),
  };
}

/** Resume an unlocked session after a service-worker restart. Raw key never enters storage.local. */
export async function openVaultWithRawKey(record, rawKeyBytes) {
  if (!record || typeof record !== 'object' || record.format !== 'totply-vault' || record.version !== VAULT_VERSION || !record.cipher || record.cipher.name !== 'AES-256-GCM') {
    throw new VaultError('INVALID_FORMAT', 'The vault is missing or damaged.');
  }
  const salt = validateKdfParams(record.kdf);
  const iv = base64ToBytes(record.cipher.iv);
  const ciphertext = base64ToBytes(record.cipher.data);
  const keyBytes = new Uint8Array(rawKeyBytes);
  if (salt.length !== 32 || iv.length !== 12 || ciphertext.length < 17 || keyBytes.length !== 32) {
    keyBytes.fill(0);
    throw new VaultError('INVALID_CREDENTIAL', 'The unlocked session is no longer valid.');
  }
  try {
    const key = await importVaultKey(keyBytes);
    let plaintext;
    try {
      plaintext = await decryptBytes(ciphertext, key, iv, vaultAad(record.kdf));
    } catch {
      throw new VaultError('INVALID_CREDENTIAL', 'The unlocked session is no longer valid.');
    }
    try {
      const payload = parseEncryptedPayload(plaintext);
      if (!payload || payload.schema !== 1 || !Array.isArray(payload.accounts)) throw new VaultError('INVALID_FORMAT', 'Unsupported vault payload.');
      return { payload, key };
    } finally {
      plaintext.fill(0);
    }
  } finally {
    keyBytes.fill(0);
  }
}
