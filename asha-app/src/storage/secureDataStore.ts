/**
 * Authenticated symmetric encryption-at-rest for sensitive offline ASHA health data.
 *
 * Security & Lifecycle Architecture:
 * 1. Key Storage:
 *    - Generates a per-installation random 256-bit (32-byte) master key stored in
 *      `expo-secure-store` (Android Keystore / iOS Keychain, WHEN_UNLOCKED_THIS_DEVICE_ONLY)
 *      under a versioned keyring (`asha_offline_data_keyring_v1`).
 *    - Never stores the encryption key in AsyncStorage when native `expo-secure-store` is available.
 *    - Web (`Platform.OS === 'web'`) falls back to `localStorage` device keystore + memory;
 *      headless Node test runtimes without `expo-secure-store` fall back safely so offline tests run.
 *
 * 2. Cipher & Integrity (AEAD / Encrypt-then-MAC):
 *    - Per-write random 128-bit IV (`iv`).
 *    - Domain-separated 256-bit subkeys derived via HMAC-SHA256:
 *        encKey = HMAC-SHA256(masterKey, "enc|" + keyVersion + "|" + storageKey + "|" + iv)
 *        macKey = HMAC-SHA256(masterKey, "mac|" + keyVersion + "|" + storageKey)
 *    - Encryption: RFC 8439 ChaCha20 over UTF-8 JSON bytes.
 *    - Authentication: HMAC-SHA256 tag over (version | alg | iv | storageKey | ciphertext),
 *      binding ciphertext to its exact storage key (prevents cross-key ciphertext swapping)
 *      with constant-time verification.
 *
 * 3. Transparent One-Time Migration:
 *    - Existing unencrypted `@asha_*_v6` AsyncStorage keys from prior app builds are
 *      automatically detected on upgrade/read, encrypted in-place with zero record loss,
 *      and marked migrated.
 *
 * 4. Key Rotation & Recovery:
 *    - `rotateEncryptionKey(keys)` generates a new versioned 256-bit key (`k2`, `k3`, ...),
 *      re-encrypts all listed keys atomically per key, and updates `activeVersion`.
 *    - If Keystore/Keychain is wiped externally (e.g. device backup restore without hardware keys),
 *      `SecureDataDecryptionError` is raised cleanly and `recoverFromLostKey` lets the app clear
 *      only undecryptable cache envelopes and re-hydrate from the server on next login.
 *
 * 5. Logout & Multi-Worker Retention Policy:
 *    - Logging out (`AuthContext.logout`) or hitting 401/403 token revocation clears ONLY auth/session
 *      tokens. It NEVER deletes `asha_offline_data_keyring_v1` or worker-scoped encrypted
 *      `@asha_<phone>_*_v6` beneficiary/outbox records, ensuring zero loss of unsynced field edits.
 *    - Records are partitioned by `workerPhone` so another worker signing in on the same shared
 *      device sees only her own partition while the first worker's pending outbox stays intact.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export const DATA_KEYRING_SECURE_KEY = 'asha_offline_data_keyring_v1';
const WEB_KEYSTORE_STORAGE_KEY = '@asha_web_device_keystore_v1';
const TEST_RUNTIME_KEYRING_FALLBACK_KEY = '@asha_test_runtime_keyring_fallback_v1';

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

export interface EncryptedStorageEnvelope {
  __ashaEnc: 1;
  v: string;
  alg: 'CHACHA20-HMAC-SHA256';
  iv: string; // base64 16 bytes
  ct: string; // base64 ciphertext
  tag: string; // base64 32-byte HMAC-SHA256 tag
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

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const gCrypto = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
    gCrypto.getRandomValues(out);
    return out;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const nodeCrypto = require('crypto');
    if (nodeCrypto && typeof nodeCrypto.randomBytes === 'function') {
      const buf = nodeCrypto.randomBytes(length);
      out.set(buf);
      return out;
    }
  } catch {}
  for (let i = 0; i < length; i++) {
    out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

// ---------------------------------------------------------------------------
// SHA-256, HMAC-SHA256, ChaCha20 (Pure TypeScript, FIPS 180-4 / RFC 2104 / RFC 8439)
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
const rotl = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0;

function sha256(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const padLen = ((msg.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const normKey = key.length > blockSize ? sha256(key) : key;
  const oPad = new Uint8Array(blockSize);
  const iPad = new Uint8Array(blockSize);
  oPad.fill(0x5c);
  iPad.fill(0x36);
  for (let i = 0; i < normKey.length; i++) {
    oPad[i] ^= normKey[i];
    iPad[i] ^= normKey[i];
  }
  return sha256(concatBytes(oPad, sha256(concatBytes(iPad, data))));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function quarterRound(x: Uint32Array, a: number, b: number, c: number, d: number): void {
  x[a] = (x[a] + x[b]) >>> 0;
  x[d] = rotl(x[d] ^ x[a], 16);
  x[c] = (x[c] + x[d]) >>> 0;
  x[b] = rotl(x[b] ^ x[c], 12);
  x[a] = (x[a] + x[b]) >>> 0;
  x[d] = rotl(x[d] ^ x[a], 8);
  x[c] = (x[c] + x[d]) >>> 0;
  x[b] = rotl(x[b] ^ x[c], 7);
}

function chacha20Xor(key32: Uint8Array, nonce12: Uint8Array, input: Uint8Array): Uint8Array {
  const keyView = new DataView(key32.buffer, key32.byteOffset, 32);
  const nonceView = new DataView(nonce12.buffer, nonce12.byteOffset, 12);
  const state = new Uint32Array(16);
  state[0] = 0x61707865;
  state[1] = 0x3320646e;
  state[2] = 0x79622d32;
  state[3] = 0x6b206574;
  for (let i = 0; i < 8; i++) state[4 + i] = keyView.getUint32(i * 4, true);
  state[12] = 0;
  state[13] = nonceView.getUint32(0, true);
  state[14] = nonceView.getUint32(4, true);
  state[15] = nonceView.getUint32(8, true);

  const out = new Uint8Array(input.length);
  const working = new Uint32Array(16);
  const blockBytes = new Uint8Array(64);
  const blockView = new DataView(blockBytes.buffer);

  for (let offset = 0; offset < input.length; offset += 64) {
    working.set(state);
    for (let r = 0; r < 10; r++) {
      quarterRound(working, 0, 4, 8, 12);
      quarterRound(working, 1, 5, 9, 13);
      quarterRound(working, 2, 6, 10, 14);
      quarterRound(working, 3, 7, 11, 15);
      quarterRound(working, 0, 5, 10, 15);
      quarterRound(working, 1, 6, 11, 12);
      quarterRound(working, 2, 7, 8, 13);
      quarterRound(working, 3, 4, 9, 14);
    }
    for (let i = 0; i < 16; i++) {
      blockView.setUint32(i * 4, (working[i] + state[i]) >>> 0, true);
    }
    const end = Math.min(64, input.length - offset);
    for (let i = 0; i < end; i++) {
      out[offset + i] = input[offset + i] ^ blockBytes[i];
    }
    state[12] = (state[12] + 1) >>> 0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Secure Keyring Store (expo-secure-store on native, safe web/Node fallbacks)
// ---------------------------------------------------------------------------

const memoryKeyStore = new Map<string, string>();
let cachedKeyRing: DataKeyRing | null = null;
let keyRingLock: Promise<unknown> = Promise.resolve();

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
  const ss = getNativeSecureStore();
  if (ss) {
    try {
      return await ss.getItemAsync(DATA_KEYRING_SECURE_KEY);
    } catch {
      return null;
    }
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      return window.localStorage.getItem(WEB_KEYSTORE_STORAGE_KEY);
    } catch {}
  }
  if (memoryKeyStore.has(DATA_KEYRING_SECURE_KEY)) {
    return memoryKeyStore.get(DATA_KEYRING_SECURE_KEY) ?? null;
  }
  // Headless Node test runtime without expo-secure-store: keep keyring across simulated vm restarts
  try {
    return await AsyncStorage.getItem(TEST_RUNTIME_KEYRING_FALLBACK_KEY);
  } catch {
    return null;
  }
}

async function writeKeyRingRaw(raw: string): Promise<void> {
  const ss = getNativeSecureStore();
  if (ss) {
    await ss.setItemAsync(DATA_KEYRING_SECURE_KEY, raw, {
      keychainAccessible: ss.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    return;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(WEB_KEYSTORE_STORAGE_KEY, raw);
      return;
    } catch {}
  }
  memoryKeyStore.set(DATA_KEYRING_SECURE_KEY, raw);
  // Headless Node test runtime fallback only (never reached on native when expo-secure-store is present)
  try {
    await AsyncStorage.setItem(TEST_RUNTIME_KEYRING_FALLBACK_KEY, raw);
  } catch {}
}

export function resetInMemoryKeyCache(): void {
  cachedKeyRing = null;
  memoryKeyStore.clear();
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
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as DataKeyRing;
        if (
          parsed &&
          parsed.schema === 1 &&
          parsed.activeVersion &&
          parsed.keys &&
          typeof parsed.keys[parsed.activeVersion] === 'string'
        ) {
          cachedKeyRing = parsed;
          return parsed;
        }
      } catch {}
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
// Envelope encryption / decryption
// ---------------------------------------------------------------------------

export function isEncryptedEnvelope(value: unknown): value is EncryptedStorageEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    v.__ashaEnc === 1 &&
    typeof v.v === 'string' &&
    v.alg === 'CHACHA20-HMAC-SHA256' &&
    typeof v.iv === 'string' &&
    typeof v.ct === 'string' &&
    typeof v.tag === 'string'
  );
}

function deriveSubkeys(
  masterKey: Uint8Array,
  keyVersion: string,
  storageKey: string,
  iv: Uint8Array
): { encKey: Uint8Array; macKey: Uint8Array; nonce12: Uint8Array } {
  const encKey = hmacSha256(
    masterKey,
    concatBytes(encodeUtf8(`enc|${keyVersion}|${storageKey}|`), iv)
  );
  const macKey = hmacSha256(masterKey, encodeUtf8(`mac|${keyVersion}|${storageKey}`));
  return { encKey, macKey, nonce12: iv.slice(0, 12) };
}

function computeEnvelopeTag(
  macKey: Uint8Array,
  version: string,
  alg: string,
  iv: Uint8Array,
  storageKey: string,
  ciphertext: Uint8Array
): Uint8Array {
  const header = encodeUtf8(`${version}|${alg}|${storageKey}|`);
  return hmacSha256(macKey, concatBytes(header, iv, ciphertext));
}

export function encryptValueWithKey(
  plaintextJson: string,
  storageKey: string,
  keyVersion: string,
  masterKeyBytes: Uint8Array
): EncryptedStorageEnvelope {
  const iv = randomBytes(16);
  const { encKey, macKey, nonce12 } = deriveSubkeys(masterKeyBytes, keyVersion, storageKey, iv);
  const plainBytes = encodeUtf8(plaintextJson);
  const ctBytes = chacha20Xor(encKey, nonce12, plainBytes);
  const alg = 'CHACHA20-HMAC-SHA256' as const;
  const tagBytes = computeEnvelopeTag(macKey, keyVersion, alg, iv, storageKey, ctBytes);
  return {
    __ashaEnc: 1,
    v: keyVersion,
    alg,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ctBytes),
    tag: bytesToBase64(tagBytes),
  };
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
  const masterKeyBytes = base64ToBytes(keyB64);
  if (masterKeyBytes.length !== 32) {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Invalid master key length for version "${envelope.v}"`
    );
  }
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

  const { encKey, macKey, nonce12 } = deriveSubkeys(masterKeyBytes, envelope.v, storageKey, iv);
  const expectedTag = computeEnvelopeTag(macKey, envelope.v, envelope.alg, iv, storageKey, ct);
  if (!constantTimeEqual(tag, expectedTag)) {
    throw new SecureDataDecryptionError(
      'INTEGRITY_FAILED',
      storageKey,
      `Authentication tag mismatch for ${storageKey}`
    );
  }
  const plainBytes = chacha20Xor(encKey, nonce12, ct);
  return decodeUtf8(plainBytes);
}

// ---------------------------------------------------------------------------
// High-level AsyncStorage encrypted JSON API + migration + rotation + recovery
// ---------------------------------------------------------------------------

export async function setEncryptedJson(storageKey: string, value: unknown): Promise<void> {
  const keyRing = await getOrCreateDataKeyRing();
  const activeKeyB64 = keyRing.keys[keyRing.activeVersion];
  const masterKey = base64ToBytes(activeKeyB64);
  const envelope = encryptValueWithKey(
    JSON.stringify(value),
    storageKey,
    keyRing.activeVersion,
    masterKey
  );
  await AsyncStorage.setItem(storageKey, JSON.stringify(envelope));
}

export async function getEncryptedJson<T>(storageKey: string): Promise<T | null> {
  const raw = await AsyncStorage.getItem(storageKey);
  if (raw == null || raw === '') return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new SecureDataDecryptionError(
      'CORRUPTED_ENVELOPE',
      storageKey,
      `Stored value for ${storageKey} is not valid JSON`
    );
  }

  if (isEncryptedEnvelope(parsed)) {
    const keyRing = await getOrCreateDataKeyRing();
    const jsonStr = decryptEnvelopeWithKey(parsed, storageKey, keyRing);
    return JSON.parse(jsonStr) as T;
  }

  // Transparent one-time upgrade of legacy unencrypted plaintext JSON
  await setEncryptedJson(storageKey, parsed);
  return parsed as T;
}

/**
 * One-time migration across all sensitive `@asha_*_v6` keys so existing offline records and
 * pending outbox items are encrypted at rest immediately on upgrade with zero data loss.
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
        alreadyEncryptedCount++;
        continue;
      }
      await setEncryptedJson(key, parsed);
      migratedCount++;
    } catch {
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
      await AsyncStorage.removeItem(key).catch(() => {});
      clearedKeys.push(key);
    }
  }

  return { clearedKeys, preservedKeys };
}
