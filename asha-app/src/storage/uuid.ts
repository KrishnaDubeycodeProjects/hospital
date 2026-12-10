/**
 * Lightweight RFC4122 version 4 compliant UUID generator.
 * Prefers platform CSPRNG (`globalThis.crypto` or `expo-crypto`) across Android, iOS, and Web.
 */
function formatUuidFromBytes(bytes: Uint8Array): string {
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // Fall through to getRandomValues / expo-crypto
    }
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    try {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return formatUuidFromBytes(bytes);
    } catch {
      // Fall through to expo-crypto
    }
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const expoCrypto = require('expo-crypto') as {
      randomUUID?: () => string;
      getRandomBytes?: (size: number) => Uint8Array;
    };
    if (typeof expoCrypto?.randomUUID === 'function') {
      return expoCrypto.randomUUID();
    }
    if (typeof expoCrypto?.getRandomBytes === 'function') {
      const bytes = expoCrypto.getRandomBytes(16);
      if (bytes && bytes.length === 16) {
        return formatUuidFromBytes(new Uint8Array(bytes));
      }
    }
  } catch {
    // Unavailable outside native/Expo runtime
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
