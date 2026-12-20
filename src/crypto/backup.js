import {
  DEFAULT_ITERATIONS, MAX_ITERATIONS, MIN_ITERATIONS, VaultError, base64ToBytes, bytesToBase64,
  deriveVaultMaterial, importVaultKey, parseEncryptedPayload, randomBytes, utf8Encode,
} from './webcrypto.js';

export const BACKUP_FORMAT = 'totply-encrypted-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_CHARS = 12_000_000;

function backupAad(kdf, createdAt) {
  return utf8Encode(`totply:backup:v${BACKUP_VERSION}|PBKDF2-SHA-256|${kdf.iterations}|${kdf.salt}|${createdAt}`);
}

function validateBackupHeader(backup) {
  if (!backup || typeof backup !== 'object' || backup.format !== BACKUP_FORMAT || backup.version !== BACKUP_VERSION || !backup.kdf || backup.kdf.name !== 'PBKDF2-SHA-256' || !Number.isInteger(backup.kdf.iterations) || backup.kdf.iterations < MIN_ITERATIONS || backup.kdf.iterations > MAX_ITERATIONS || typeof backup.kdf.salt !== 'string' || !backup.cipher || backup.cipher.name !== 'AES-256-GCM' || typeof backup.cipher.iv !== 'string' || typeof backup.cipher.data !== 'string') {
    throw new VaultError('INVALID_FORMAT', 'This is not a valid TOTPly encrypted backup.');
  }
  const salt = base64ToBytes(backup.kdf.salt);
  const iv = base64ToBytes(backup.cipher.iv);
  const ciphertext = base64ToBytes(backup.cipher.data);
  if (salt.length !== 32 || iv.length !== 12 || ciphertext.length < 17) throw new VaultError('INVALID_FORMAT', 'The backup is damaged or incomplete.');
  if (typeof backup.createdAt !== 'string' || !Number.isFinite(Date.parse(backup.createdAt)) || new Date(Date.parse(backup.createdAt)).toISOString() !== backup.createdAt) {
    throw new VaultError('INVALID_FORMAT', 'The backup is damaged or has invalid metadata.');
  }
  return { salt, iv, ciphertext };
}

/** Backups are always encrypted. There is deliberately no plaintext export path. */
export async function encryptBackup(accounts, passphrase, { iterations = DEFAULT_ITERATIONS, now = new Date() } = {}) {
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 256 || !passphrase.trim()) {
    throw new VaultError('WEAK_CREDENTIAL', 'Use a backup password of at least 12 characters.');
  }
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) throw new VaultError('INVALID_FORMAT', 'Unsupported key derivation strength.');
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const kdf = { name: 'PBKDF2-SHA-256', iterations, salt: bytesToBase64(salt) };
  const createdAt = now.toISOString();
  const { key, rawKey } = await deriveVaultMaterial(passphrase, salt, iterations);
  try {
    const plaintext = utf8Encode(JSON.stringify({ format: 'totply-backup', version: BACKUP_VERSION, accounts }));
    let encrypted;
    try {
      encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: backupAad(kdf, createdAt), tagLength: 128 }, key, plaintext));
    } finally {
      plaintext.fill(0);
    }
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt,
      kdf,
      cipher: { name: 'AES-256-GCM', iv: bytesToBase64(iv), data: bytesToBase64(encrypted) },
    };
  } finally {
    rawKey.fill(0);
  }
}

/** Returns the decrypted backup object. Callers validate accounts before merging. */
export async function decryptBackup(input, passphrase) {
  let backup = input;
  if (typeof input === 'string') {
    if (input.length > MAX_BACKUP_CHARS) throw new VaultError('INVALID_FORMAT', 'This backup file is too large.');
    try {
      backup = JSON.parse(input);
    } catch {
      throw new VaultError('INVALID_FORMAT', 'This is not a valid TOTPly encrypted backup.');
    }
  }
  const { salt, iv, ciphertext } = validateBackupHeader(backup);
  if (typeof passphrase !== 'string' || !passphrase.length || passphrase.length > 256) {
    throw new VaultError('INVALID_CREDENTIAL', 'Enter the password used to encrypt this backup.');
  }
  const { key, rawKey } = await deriveVaultMaterial(passphrase, salt, backup.kdf.iterations);
  try {
    let plaintext;
    try {
      plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: backupAad(backup.kdf, backup.createdAt), tagLength: 128 }, key, ciphertext));
    } catch {
      throw new VaultError('INVALID_CREDENTIAL', 'The backup password is incorrect or the file was modified.');
    }
    try {
      const payload = parseEncryptedPayload(plaintext);
      if (!payload || payload.format !== 'totply-backup' || payload.version !== BACKUP_VERSION || !Array.isArray(payload.accounts)) {
        throw new VaultError('INVALID_FORMAT', 'The decrypted data is not a TOTPly backup.');
      }
      return payload;
    } finally {
      plaintext.fill(0);
    }
  } finally {
    rawKey.fill(0);
  }
}
