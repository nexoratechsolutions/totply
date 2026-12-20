/** IndexedDB stores only the authenticated ciphertext envelope, never plaintext accounts. */
const DB_NAME = 'totply-vault';
const DB_VERSION = 1;
const STORE = 'sealed';
const RECORD_KEY = 'v1';

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('Encrypted storage transaction was aborted.'));
  });
}

async function open() {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
  };
  const db = await requestResult(request);
  db.onversionchange = () => db.close();
  return db;
}

export async function readVaultRecord() {
  const db = await open();
  try {
    const transaction = db.transaction(STORE, 'readonly');
    const value = await requestResult(transaction.objectStore(STORE).get(RECORD_KEY));
    return value ?? null;
  } finally {
    db.close();
  }
}

export async function writeVaultRecord(record) {
  const db = await open();
  try {
    const transaction = db.transaction(STORE, 'readwrite');
    // Await durability before publishing the new in-memory record.
    const finished = transactionDone(transaction);
    transaction.objectStore(STORE).put(record, RECORD_KEY);
    await finished;
  } finally {
    db.close();
  }
}

export async function clearVaultRecord() {
  const db = await open();
  try {
    const transaction = db.transaction(STORE, 'readwrite');
    const finished = transactionDone(transaction);
    transaction.objectStore(STORE).delete(RECORD_KEY);
    await finished;
  } finally {
    db.close();
  }
  // Clear committed pages as well as the live record. Backups are separate user files.
  if (typeof indexedDB.deleteDatabase === 'function') {
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
  }
}
