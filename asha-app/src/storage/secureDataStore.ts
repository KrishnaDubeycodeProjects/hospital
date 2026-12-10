/**
 * Authenticated symmetric encryption-at-rest for sensitive offline ASHA health data.
 *
 * Security & Lifecycle Architecture:
 * 1. Fail-Closed Key Storage:
 *    - Generates a per-installation random 256-bit (32-byte) master key via CSPRNG and stores
 *      it in `expo-secure-store` (Android Keystore / iOS Keychain, WHEN_UNLOCKED_THIS_DEVICE_ONLY)
 *      under a versioned keyring (`asha_offline_data_keyring_v1`).
 *    - On native mobile (`Platform.OS !== 'web'`), NEVER falls back to storing keys in
 *      AsyncStorage or memory when `expo-secure-store` is unavailable or fails.
 *    - Distinguishes keystore read errors (`SecureStorageError('KEYSTORE_READ_FAILED')`) from
 *      missing keys, and refuses to overwrite an existing encrypted install when the key is
 *      missing (`SecureDataDecryptionError('KEY_MISSING')`).
 *    - Node unit tests may inject an explicit keystore via `configureTestKeystore(adapter)`.
 *
 * 2. Audited AEAD Cipher & Integrity (`@noble/ciphers` + `@noble/hashes`):
 *    - Encryption & Authentication: RFC 8439 ChaCha20-Poly1305 AEAD (`chacha20poly1305` from
 *      `@noble/ciphers/chacha.js`) with a fresh CSPRNG 96-bit (12-byte) nonce per write.
 *    - Associated Authenticated Data (AAD): `v2|<keyVersion>|<storageKey>`, binding every
 *      ciphertext to its key version and exact AsyncStorage key (prevents ciphertext swapping).
 *    - Legacy v1 (`CHACHA20-HMAC-SHA256`) envelopes remain readable during upgrade via
 *      `@noble/ciphers/chacha.js` (`chacha20`) + `@noble/hashes/hmac.js` (`hmac(sha256, ...)`),
 *      with zero hand-rolled cryptographic primitives and zero insecure PRNG fallbacks.
 *
 * 3. Transparent One-Time Migration:
 *    - Existing unencrypted `@asha_*_v6` AsyncStorage keys and legacy v1 envelopes are
 *      detected on upgrade, encrypted in-place with ChaCha20-Poly1305, and marked migrated
 *      only after every key succeeds.
 *
 * 4. Key Rotation & Recovery:
 *    - `rotateEncryptionKey(keys)` generates a new versioned 256-bit key (`k2`, `k3`, ...),
 *      re-encrypts all listed keys, and updates `activeVersion`.
 *    - If Keystore/Keychain is wiped externally, `SecureDataDecryptionError('KEY_MISSING')`
 *      is raised cleanly and `recoverUndecryptableKeys` can explicitly clear undecryptable caches.
 *
 * 5. Logout & Multi-Worker Retention Policy:
 *    - Logging out (`AuthContext.logout`) or hitting 401/403 token revocation clears ONLY auth/session
 *      tokens. It NEVER deletes `asha_offline_data_keyring_v1` or worker-scoped encrypted
 *      `@asha_<phone>_*_v6` beneficiary/outbox records, ensuring zero loss of unsynced field edits.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { chacha20poly1305, chacha20 } from '@noble/ciphers/chacha.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const DATA_KEYRING_SECURE_KEY = 'asha_offline_data_keyring_v1';
const WEB_KEYSTORE_STORAGE_KEY = '@asha_web_device_keystore_v1';

export const LOGOUT_RETENTION_POLICY = {
  clearSessionTokensOnLogout: true,
  preserveEncryptedBeneficiaryDataOnLogout: true,
  preservePendingOutboxOnLogout: true,
  preserveEncryptionKeyOnLogout: true,
  partitionByWorkerPhone: true,
} as const;

export interface DataKeyRing {
  schema: 1;
  activeVersion: string;
  keys: Record<string, string>; // keyVersion -> base64 32-byte key
  createdAt: string;
  rotatedAt?: string;
}

export interface EncryptedStorageEnvelopeV2 {
  __ashaEnc: 1;
  v: string;
  alg: 'CHACHA20-POLY1305';
  nonce: string; // base64 12 bytes
  ct: string; // base64 ciphertext + 16-byte Poly1305 tag
}

export interface EncryptedStorageEnvelopeV1 {
  __ashaEnc: 1;
  v: string;
  alg: 'CHACHA20-HMAC-SHA256';
  iv: string; // base64 16 bytes
  ct: string; // base64 ciphertext
  tag: string; // base64 32-byte HMAC-SHA256 tag
}

export type EncryptedStorageEnvelope = EncryptedStorageEnvelopeV2 | EncryptedStorageEnvelopeV1;

export type SecureStorageErrorCode =
  | 'CSPRNG_UNAVAILABLE'
  | 'KEYSTORE_UNAVAILABLE'
  | 'KEYSTORE_READ_FAILED'
  | 'KEYSTORE_WRITE_FAILED'
  | 'KEY_CORRUPTED';

export class SecureStorageError extends Error {
  code: SecureStorageErrorCode;

  constructor(code: SecureStorageErrorCode, message: string) {
    super(message);
    this.name = 'SecureStorageError';
    this.code = code;
  }
}

export class SecureDataDecryptionError extends Error {
  code: 'KEY_MISSING' | 'INTEGRITY_FAILED' | 'CORRUPTED_ENVELOPE';
  storageKey: string;

  constructor(
    code: 'KEY_MISSING' | 'INTEGRITY_FAILED' | 'CORRUPTED_ENVELOPE',
    storageKey: string,
    message: string
  ) {
    super(message);
    this.name = 'SecureDataDecryptionError';
    this.code = code;
    this.storageKey = storageKey;
  }
}

export interface TestKeystoreAdapter {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: unknown): Promise<void>;
  deleteItemAsync?(key: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Base64 & UTF-8 helpers (pure JS, zero Node/browser global assumptions)
// ---------------------------------------------------------------------------

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Uint8Array(256);
B64_LOOKUP.fill(255);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triple >>> 18) & 63];
    out += B64_CHARS[(triple >>> 12) & 63];
    out += hasB1 ? B64_CHARS[(triple >>> 6) & 63] : '=';
    out += hasB2 ? B64_CHARS[triple & 63] : '=';
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const len = clean.length;
  if (len % 4 !== 0) {
    throw new Error('Invalid base64 length');
  }
  let pad = 0;
  if (len >= 2) {
    if (clean[len - 1] === '=') pad++;
    if (clean[len - 2] === '=') pad++;
  }
  const outLen = (len / 4) * 3 - pad;
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = B64_LOOKUP[clean.charCodeAt(i)];
    const c1 = B64_LOOKUP[clean.charCodeAt(i + 1)];
    const c2 = clean[i + 2] === '=' ? 0 : B64_LOOKUP[clean.charCodeAt(i + 2)];
    const c3 = clean[i + 3] === '=' ? 0 : B64_LOOKUP[clean.charCodeAt(i + 3)];
    if (c0 === 255 || c1 === 255 || c2 === 255 || c3 === 255) {
      throw new Error('Invalid base64 character');
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (p < outLen) out[p++] = (triple >>> 16) & 0xff;
    if (p < outLen) out[p++] = (triple >>> 8) & 0xff;
    if (p < outLen) out[p++] = triple & 0xff;
  }
  return out;
}

function encodeUtf8(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 < 0xe0) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if (b0 < 0xf0) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
    }
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function getExpoCrypto(): typeof import('expo-crypto') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-crypto');
    if (mod && typeof mod.getRandomBytes === 'function') {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

export function randomBytes(length: number): Uint8Array {
  if (!Number.isInteger(length) || length < 0) {
    throw new SecureStorageError('CSPRNG_UNAVAILABLE', `Invalid random byte length: ${length}`);
  }
  const gCrypto = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
    const out = new Uint8Array(length);
    gCrypto.getRandomValues(out);
    return out;
  }
  const expoCrypto = getExpoCrypto();
  if (expoCrypto) {
    try {
      const bytes = expoCrypto.getRandomBytes(length);
      if (bytes instanceof Uint8Array && bytes.length === length) {
        return bytes;
      }
    } catch {
      // Fall through to fail closed
    }
  }
  throw new SecureStorageError(
    'CSPRNG_UNAVAILABLE',
    'Cryptographically secure random number generator is unavailable on this device.'
  );
}

// ---------------------------------------------------------------------------
// Fail-Closed Keyring Store (expo-secure-store on native, test hook for Node)
// ---------------------------------------------------------------------------

let testKeystoreAdapter: TestKeystoreAdapter | null = null;
let cachedKeyRing: DataKeyRing | null = null;
let keyRingLock: Promise<unknown> = Promise.resolve();
const MAX_DECRYPT_CACHE_ENTRIES = 40;
const decryptedReadCache = new Map<string, { raw: string; plainJson: string }>();
const decodedKeysCache = new Map<string, Uint8Array>();

function clearRuntimeCryptoCaches(): void {
  decryptedReadCache.clear();
  decodedKeysCache.clear();
}

function cacheDecryptedEntry(storageKey: string, raw: string, plainJson: string): void {
  if (decryptedReadCache.size >= MAX_DECRYPT_CACHE_ENTRIES && !decryptedReadCache.has(storageKey)) {
    const oldest = decryptedReadCache.keys().next().value;
    if (oldest !== undefined) decryptedReadCache.delete(oldest);
  }
  decryptedReadCache.set(storageKey, { raw, plainJson });
}

function getMasterKeyBytes(keyVersion: string, keyRing: DataKeyRing): Uint8Array {
  const cached = decodedKeysCache.get(keyVersion);
  if (cached) return cached;
  const keyB64 = keyRing.keys[keyVersion];
  if (!keyB64) {
    throw new SecureStorageError('KEY_CORRUPTED', `Missing encryption key version "${keyVersion}".`);
  }
  const bytes = base64ToBytes(keyB64);
  if (bytes.length !== 32) {
    throw new SecureStorageError('KEY_CORRUPTED', 'Master encryption key must be 32 bytes.');
  }
  decodedKeysCache.set(keyVersion, bytes);
  return bytes;
}

export function configureTestKeystore(adapter: TestKeystoreAdapter | null): void {
  testKeystoreAdapter = adapter;
  cachedKeyRing = null;
  clearRuntimeCryptoCaches();
}

function withKeyRingLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = keyRingLock.then(fn, fn);
  keyRingLock = run.catch(() => undefined);
  return run;
}

function getNativeSecureStore(): typeof import('expo-secure-store') | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-secure-store');
    if (mod && typeof mod.getItemAsync === 'function' && typeof mod.setItemAsync === 'function') {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

async function readKeyRingRaw(): Promise<string | null> {
  if (testKeystoreAdapter) {
    try {
      return await testKeystoreAdapter.getItemAsync(DATA_KEYRING_SECURE_KEY);
    } catch (err: any) {
      throw new SecureStorageError(
        'KEYSTORE_READ_FAILED',
        `Failed to read encryption keyring from test keystore: ${err?.message || 'unknown error'}`
      );
    }
  }

  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || !window.localStorage) {
      throw new SecureStorageError(
        'KEYSTORE_UNAVAILABLE',
        'Web localStorage keystore is unavailable.'
      );
    }
    try {
      return window.localStorage.getItem(WEB_KEYSTORE_STORAGE_KEY);
    } catch (err: any) {
      throw new SecureStorageError(
        'KEYSTORE_READ_FAILED',
        `Failed to read encryption keyring from web keystore: ${err?.message || 'unknown error'}`
      );
    }
  }

  const ss = getNativeSecureStore();
  if (!ss) {
    throw new SecureStorageError(
      'KEYSTORE_UNAVAILABLE',
      'Secure hardware keystore (expo-secure-store) is unavailable on this device.'
    );
  }
  try {
    return await ss.getItemAsync(DATA_KEYRING_SECURE_KEY);
  } catch (err: any) {
    throw new SecureStorageError(
      'KEYSTORE_READ_FAILED',
      `Failed to read encryption keyring from secure keystore: ${err?.message || 'unknown error'}`
    );
  }
}

async function writeKeyRingRaw(raw: string): Promise<void> {
  if (testKeystoreAdapter) {
    try {
      await testKeystoreAdapter.setItemAsync(DATA_KEYRING_SECURE_KEY, raw, {
        keychainAccessible: 1,
      });
      return;
    } catch (err: any) {
      throw new SecureStorageError(
        'KEYSTORE_WRITE_FAILED',
        `Failed to persist encryption keyring to test keystore: ${err?.message || 'unknown error'}`
      );
    }
  }

  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || !window.localStorage) {
      throw new SecureStorageError(
        'KEYSTORE_UNAVAILABLE',
        'Web localStorage keystore is unavailable.'
      );
    }
    try {
      window.localStorage.setItem(WEB_KEYSTORE_STORAGE_KEY, raw);
      return;
    } catch (err: any) {
      throw new SecureStorageError(
        'KEYSTORE_WRITE_FAILED',
        `Failed to persist encryption keyring to web keystore: ${err?.message || 'unknown error'}`
      );
    }
  }

  const ss = getNativeSecureStore();
  if (!ss) {
    throw new SecureStorageError(
      'KEYSTORE_UNAVAILABLE',
      'Secure hardware keystore (expo-secure-store) is unavailable on this device.'
    );
  }
  try {
    await ss.setItemAsync(DATA_KEYRING_SECURE_KEY, raw, {
      keychainAccessible: ss.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } catch (err: any) {
    throw new SecureStorageError(
      'KEYSTORE_WRITE_FAILED',
      `Failed to persist encryption keyring to secure keystore: ${err?.message || 'unknown error'}`
    );
  }
}

export function resetInMemoryKeyCache(): void {
  cachedKeyRing = null;
  clearRuntimeCryptoCaches();
}

async function findExistingEncryptedStorageKey(): Promise<string | null> {
  if (typeof AsyncStorage.getAllKeys !== 'function') {
    return null;
  }
  const allKeys = await AsyncStorage.getAllKeys();
  const ashaKeys = allKeys.filter((k) => typeof k === 'string' && k.startsWith('@asha_'));
  for (const key of ashaKeys) {
    const raw = await AsyncStorage.getItem(key);
    if (!raw || typeof raw !== 'string') continue;
    try {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed === 'object' &&
        ('__ashaEnc' in parsed) &&
        (parsed as Record<string, unknown>).__ashaEnc != null
      ) {
        return key;
      }
    } catch {
      // Non-JSON or malformed value is not counted as a valid encrypted envelope here
    }
  }
  return null;
}

export async function getOrCreateDataKeyRing(): Promise<DataKeyRing> {
  if (cachedKeyRing && cachedKeyRing.keys[cachedKeyRing.activeVersion]) {
    return cachedKeyRing;
  }
  return withKeyRingLock(async () => {
    if (cachedKeyRing && cachedKeyRing.keys[cachedKeyRing.activeVersion]) {
      return cachedKeyRing;
    }
    const raw = await readKeyRingRaw();
    if (raw != null) {
      let parsed: DataKeyRing;
      try {
        parsed = JSON.parse(raw) as DataKeyRing;
      } catch {
        throw new SecureStorageError(
          'KEY_CORRUPTED',
          'Stored encryption keyring JSON is corrupted.'
        );
      }
      if (
        !parsed ||
        parsed.schema !== 1 ||
        !parsed.activeVersion ||
        !parsed.keys ||
        typeof parsed.keys[parsed.activeVersion] !== 'string'
      ) {
        throw new SecureStorageError(
          'KEY_CORRUPTED',
          'Stored encryption keyring schema is invalid.'
        );
      }
      cachedKeyRing = parsed;
      return parsed;
    }

    // Key is genuinely missing (`null`). Fail closed if encrypted records already exist.
    const existingEncryptedKey = await findExistingEncryptedStorageKey();
    if (existingEncryptedKey) {
      throw new SecureDataDecryptionError(
        'KEY_MISSING',
        existingEncryptedKey,
        `Encrypted offline records exist (${existingEncryptedKey}), but the encryption key is missing from secure storage.`
      );
    }

    const masterKeyBytes = randomBytes(32); // 256-bit key
    const created: DataKeyRing = {
      schema: 1,
      activeVersion: 'k1',
      keys: {
        k1: bytesToBase64(masterKeyBytes),
      },
      createdAt: new Date().toISOString(),
    };
    await writeKeyRingRaw(JSON.stringify(created));
    cachedKeyRing = created;
    return created;
  });
}

// ---------------------------------------------------------------------------
// AEAD Envelope encryption / decryption (@noble/ciphers ChaCha20-Poly1305)
// ---------------------------------------------------------------------------

export function isEncryptedEnvelope(value: unknown): value is EncryptedStorageEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.__ashaEnc !== 1 || typeof v.v !== 'string') return false;
  if (v.alg === 'CHACHA20-POLY1305') {
    return typeof v.nonce === 'string' && typeof v.ct === 'string';
  }
  if (v.alg === 'CHACHA20-HMAC-SHA256') {
    return typeof v.iv === 'string' && typeof v.ct === 'string' && typeof v.tag === 'string';
  }
  return false;
}

function buildAadBytes(keyVersion: string, storageKey: string): Uint8Array {
  return encodeUtf8(`v2|${keyVersion}|${storageKey}`);
}

export function encryptValueWithKey(
  plaintextJson: string,
  storageKey: string,
  keyVersion: string,
  masterKeyBytes: Uint8Array
): EncryptedStorageEnvelopeV2 {
  if (!(masterKeyBytes instanceof Uint8Array) || masterKeyBytes.length !== 32) {
    throw new SecureStorageError('KEY_CORRUPTED', 'Master encryption key must be 32 bytes.');
  }
  const nonce = randomBytes(12);
  const aad = buildAadBytes(keyVersion, storageKey);
  const plainBytes = encodeUtf8(plaintextJson);
  const ctBytes = chacha20poly1305(masterKeyBytes, nonce, aad).encrypt(plainBytes);
  return {
    __ashaEnc: 1,
    v: keyVersion,
    alg: 'CHACHA20-POLY1305',
    nonce: bytesToBase64(nonce),
    ct: bytesToBase64(ctBytes),
  };
}

function decryptLegacyV1Envelope(
  envelope: EncryptedStorageEnvelopeV1,
  storageKey: string,
  masterKeyBytes: Uint8Array
): string {
  let iv: Uint8Array;
  let ct: Uint8Array;
  let tag: Uint8Array;
  try {
    iv = base64ToBytes(envelope.iv);
    ct = base64ToBytes(envelope.ct);
    tag = base64ToBytes(envelope.tag);
  } catch {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Malformed encrypted payload for ${storageKey}`
    );
  }
  if (iv.length !== 16 || tag.length !== 32) {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Unexpected IV or tag length for ${storageKey}`
    );
  }

  const encKey = hmac(
    sha256,
    masterKeyBytes,
    concatBytes(encodeUtf8(`enc|${envelope.v}|${storageKey}|`), iv)
  );
  const macKey = hmac(sha256, masterKeyBytes, encodeUtf8(`mac|${envelope.v}|${storageKey}`));
  const header = encodeUtf8(`${envelope.v}|${envelope.alg}|${storageKey}|`);
  const expectedTag = hmac(sha256, macKey, concatBytes(header, iv, ct));
  if (!constantTimeEqual(tag, expectedTag)) {
    throw new SecureDataDecryptionError(
      'INTEGRITY_FAILED',
      storageKey,
      `Authentication tag mismatch for ${storageKey}`
    );
  }
  const plainBytes = chacha20(encKey, iv.slice(0, 12), ct);
  return decodeUtf8(plainBytes);
}

export function decryptEnvelopeWithKey(
  envelope: EncryptedStorageEnvelope,
  storageKey: string,
  keyRing: DataKeyRing
): string {
  const keyB64 = keyRing.keys[envelope.v];
  if (!keyB64) {
    throw new SecureDataDecryptionError(
      'KEY_MISSING',
      storageKey,
      `Missing encryption key version "${envelope.v}" for ${storageKey}`
    );
  }
  let masterKeyBytes: Uint8Array;
  try {
    masterKeyBytes = base64ToBytes(keyB64);
  } catch {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Invalid master key encoding for version "${envelope.v}"`
    );
  }
  if (masterKeyBytes.length !== 32) {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Invalid master key length for version "${envelope.v}"`
    );
  }

  if (envelope.alg === 'CHACHA20-HMAC-SHA256') {
    return decryptLegacyV1Envelope(envelope, storageKey, masterKeyBytes);
  }

  let nonce: Uint8Array;
  let ct: Uint8Array;
  try {
    nonce = base64ToBytes(envelope.nonce);
    ct = base64ToBytes(envelope.ct);
  } catch {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Malformed encrypted payload for ${storageKey}`
    );
  }
  if (nonce.length !== 12 || ct.length < 16) {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Unexpected nonce or ciphertext length for ${storageKey}`
    );
  }

  const aad = buildAadBytes(envelope.v, storageKey);
  let plainBytes: Uint8Array;
  try {
    plainBytes = chacha20poly1305(masterKeyBytes, nonce, aad).decrypt(ct);
  } catch {
    throw new SecureDataDecryptionError(
      'INTEGRITY_FAILED',
      storageKey,
      `Authentication tag mismatch for ${storageKey}`
    );
  }
  return decodeUtf8(plainBytes);
}

// ---------------------------------------------------------------------------
// High-level AsyncStorage encrypted JSON API + migration + rotation + recovery
// ---------------------------------------------------------------------------

export async function setEncryptedJson(storageKey: string, value: unknown): Promise<void> {
  const keyRing = await getOrCreateDataKeyRing();
  const masterKey = getMasterKeyBytes(keyRing.activeVersion, keyRing);
  const plainJson = JSON.stringify(value);
  const envelope = encryptValueWithKey(
    plainJson,
    storageKey,
    keyRing.activeVersion,
    masterKey
  );
  const envelopeStr = JSON.stringify(envelope);
  await AsyncStorage.setItem(storageKey, envelopeStr);
  cacheDecryptedEntry(storageKey, envelopeStr, plainJson);
}

export async function getEncryptedJson<T>(storageKey: string): Promise<T | null> {
  const raw = await AsyncStorage.getItem(storageKey);
  if (raw == null || raw === '') {
    decryptedReadCache.delete(storageKey);
    return null;
  }

  const cached = decryptedReadCache.get(storageKey);
  if (cached && cached.raw === raw) {
    return JSON.parse(cached.plainJson) as T;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    decryptedReadCache.delete(storageKey);
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Stored value for ${storageKey} is not valid JSON`
    );
  }

  if (isEncryptedEnvelope(parsed)) {
    const keyRing = await getOrCreateDataKeyRing();
    const jsonStr = decryptEnvelopeWithKey(parsed, storageKey, keyRing);
    cacheDecryptedEntry(storageKey, raw, jsonStr);
    return JSON.parse(jsonStr) as T;
  }

  // Transparent one-time upgrade of legacy unencrypted plaintext JSON
  await setEncryptedJson(storageKey, parsed);
  return parsed as T;
}

/**
 * One-time migration across all sensitive `@asha_*_v6` keys so existing offline records,
 * legacy v1 envelopes, and pending outbox items are encrypted with ChaCha20-Poly1305 AEAD.
 */
export async function migratePlaintextKeys(
  storageKeys: string[]
): Promise<{ migratedCount: number; alreadyEncryptedCount: number; failedKeys: string[] }> {
  let migratedCount = 0;
  let alreadyEncryptedCount = 0;
  const failedKeys: string[] = [];

  for (const key of storageKeys) {
    try {
      const raw = await AsyncStorage.getItem(key);
      if (raw == null || raw === '') continue;
      const parsed = JSON.parse(raw);
      if (isEncryptedEnvelope(parsed)) {
        if (parsed.alg === 'CHACHA20-POLY1305') {
          // Verify decryptability against current keyring so missing keys are caught fail-closed
          const keyRing = await getOrCreateDataKeyRing();
          decryptEnvelopeWithKey(parsed, key, keyRing);
          alreadyEncryptedCount++;
          continue;
        }
        // Upgrade legacy v1 (CHACHA20-HMAC-SHA256) envelope to v2 ChaCha20-Poly1305 AEAD
        const keyRing = await getOrCreateDataKeyRing();
        const plainJson = decryptEnvelopeWithKey(parsed, key, keyRing);
        await setEncryptedJson(key, JSON.parse(plainJson));
        migratedCount++;
        continue;
      }
      await setEncryptedJson(key, parsed);
      migratedCount++;
    } catch (err) {
      if (
        err instanceof SecureStorageError ||
        (err instanceof SecureDataDecryptionError && err.code === 'KEY_MISSING')
      ) {
        throw err;
      }
      failedKeys.push(key);
    }
  }

  return { migratedCount, alreadyEncryptedCount, failedKeys };
}

/**
 * Rotates to a fresh 256-bit key version (`k2`, `k3`, ...) and re-encrypts all listed keys.
 * Retains previous key versions in the keyring until re-encryption succeeds so partial failures
 * never orphan existing encrypted records.
 */
export async function rotateEncryptionKey(
  storageKeys: string[]
): Promise<{ newVersion: string; reencryptedCount: number }> {
  const currentRing = await getOrCreateDataKeyRing();
  const nextNumeric =
    Object.keys(currentRing.keys)
      .map((k) => Number(k.replace(/^k/, '')) || 0)
      .reduce((a, b) => Math.max(a, b), 0) + 1;
  const newVersion = `k${nextNumeric}`;
  const newKeyBytes = randomBytes(32);

  const nextRing: DataKeyRing = {
    schema: 1,
    activeVersion: newVersion,
    keys: {
      ...currentRing.keys,
      [newVersion]: bytesToBase64(newKeyBytes),
    },
    createdAt: currentRing.createdAt,
    rotatedAt: new Date().toISOString(),
  };

  await withKeyRingLock(async () => {
    await writeKeyRingRaw(JSON.stringify(nextRing));
    cachedKeyRing = nextRing;
    clearRuntimeCryptoCaches();
  });

  let reencryptedCount = 0;
  for (const key of storageKeys) {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null || raw === '') continue;
    const val = await getEncryptedJson<unknown>(key);
    if (val !== null) {
      await setEncryptedJson(key, val);
      reencryptedCount++;
    }
  }

  return { newVersion, reencryptedCount };
}

/**
 * Recovery helper when hardware keystore/keychain keys are lost externally (or ciphertext tampered).
 * Clears only undecryptable encrypted envelopes while preserving any readable/plaintext keys.
 */
export async function recoverUndecryptableKeys(
  storageKeys: string[]
): Promise<{ clearedKeys: string[]; preservedKeys: string[] }> {
  const clearedKeys: string[] = [];
  const preservedKeys: string[] = [];

  for (const key of storageKeys) {
    try {
      const val = await getEncryptedJson<unknown>(key);
      if (val !== null) preservedKeys.push(key);
    } catch {
      decryptedReadCache.delete(key);
      await AsyncStorage.removeItem(key).catch(() => {});
      clearedKeys.push(key);
    }
  }

  return { clearedKeys, preservedKeys };
}
