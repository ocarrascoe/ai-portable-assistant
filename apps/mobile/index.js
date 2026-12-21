import * as Crypto from 'expo-crypto';
import { registerRootComponent } from 'expo';
import App from './src/App';

if (typeof globalThis.crypto !== 'object' || globalThis.crypto === null) {
  // @ts-expect-error minimal CSPRNG polyfill for @noble/ed25519 on Hermes
  globalThis.crypto = {};
}
if (typeof globalThis.crypto.getRandomValues !== 'function') {
  globalThis.crypto.getRandomValues = ((array) => Crypto.getRandomValues(array));
}

registerRootComponent(App);
