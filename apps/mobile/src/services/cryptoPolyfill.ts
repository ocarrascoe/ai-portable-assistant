import * as Crypto from 'expo-crypto';

type CryptoLike = {
  getRandomValues?: <T extends ArrayBufferView>(array: T) => T;
};

type GlobalWithCrypto = typeof globalThis & {
  crypto?: CryptoLike;
};

export function installCryptoGetRandomValuesPolyfill(): void {
  const g = globalThis as GlobalWithCrypto;
  if (typeof g.crypto?.getRandomValues === 'function') {
    return;
  }

  const getRandomValues = <T extends ArrayBufferView>(array: T): T =>
    Crypto.getRandomValues(
      array as unknown as Parameters<typeof Crypto.getRandomValues>[0],
    ) as unknown as T;

  if (typeof g.crypto === 'object' && g.crypto !== null) {
    try {
      g.crypto.getRandomValues = getRandomValues;
      if (typeof g.crypto.getRandomValues === 'function') {
        return;
      }
    } catch {
      // Property may be read-only on Hermes; try defineProperty below.
    }
    try {
      Object.defineProperty(g.crypto, 'getRandomValues', {
        value: getRandomValues,
        configurable: true,
        writable: true,
      });
      return;
    } catch {
      // Fall through to redefining globalThis.crypto.
    }
  }

  try {
    Object.defineProperty(g, 'crypto', {
      value: { getRandomValues },
      configurable: true,
      writable: true,
    });
  } catch {
    (g as { crypto?: CryptoLike }).crypto = { getRandomValues };
  }
}

installCryptoGetRandomValuesPolyfill();
