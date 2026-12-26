import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';

if (!ed.hashes.sha512) {
  ed.hashes.sha512 = sha512;
}

export interface ApprovalProof {
  device_id: string;
  nonce: string;
  signature: string;
}

export interface ApprovalChallengeInput {
  id: string;
  approval_nonce?: string | null;
  approval_expires_at?: string | null;
  action_sha256?: string | null;
}

export interface DeviceApprovalPublicIdentity {
  deviceId: string;
  publicKeyB64: string;
}

const IDENTITY_META_KEY = 'aipa_device_approval_meta_v1';
const IDENTITY_PRIV_KEY = 'aipa_device_approval_privkey_v1';
const BIOMETRIC_KEYCHAIN_PROMPT = 'Confirma con Face ID para firmar la aprobacion';
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return out;
}

export function decodeBase64(b64: string): Uint8Array {
  const clean = b64.trim().replace(/\s+/g, '');
  if (!clean || clean.length % 4 !== 0) {
    throw new Error('Invalid base64 string');
  }
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = (clean.length / 4) * 3 - padding;
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(clean[i]);
    const c1 = BASE64_ALPHABET.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error('Invalid base64 character');
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < outLen) out[outIdx++] = (triple >> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triple >> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triple & 0xff;
  }
  return out;
}

export function buildCanonicalApprovalMessage(
  sessionId: string,
  interactionId: string,
  actionSha256: string,
  nonce: string,
  expiresAt: string,
): string {
  return [
    'aipa-approve-v1',
    sessionId.trim(),
    interactionId.trim(),
    actionSha256.trim(),
    nonce.trim(),
    expiresAt.trim(),
  ].join('\n');
}

export async function getSecureRandomBytes(length: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(length);
  if (typeof globalThis?.crypto?.getRandomValues === 'function') {
    return globalThis.crypto.getRandomValues(bytes);
  }
  const Crypto = await import('expo-crypto');
  return Crypto.getRandomValues(bytes);
}

export function generateApprovalKeyPair(seed?: Uint8Array): {
  privateKeyB64: string;
  publicKeyB64: string;
} {
  const { secretKey, publicKey } = ed.keygen(seed);
  return {
    privateKeyB64: encodeBase64(secretKey),
    publicKeyB64: encodeBase64(publicKey),
  };
}

export function signApprovalChallengeWithKey(
  privateKeyB64: string,
  deviceId: string,
  sessionId: string,
  interaction: ApprovalChallengeInput,
): ApprovalProof | null {
  const nonce = interaction.approval_nonce?.trim();
  const expiresAt = interaction.approval_expires_at?.trim();
  const actionSha256 = interaction.action_sha256?.trim();
  if (!nonce || !expiresAt || !actionSha256) {
    return null;
  }
  const message = buildCanonicalApprovalMessage(
    sessionId,
    interaction.id,
    actionSha256,
    nonce,
    expiresAt,
  );
  const messageBytes = new TextEncoder().encode(message);
  const privateKeyBytes = decodeBase64(privateKeyB64);
  const signatureBytes = ed.sign(messageBytes, privateKeyBytes);
  return {
    device_id: deviceId.trim(),
    nonce,
    signature: encodeBase64(signatureBytes),
  };
}

export function verifyApprovalProof(
  publicKeyB64: string,
  sessionId: string,
  interaction: ApprovalChallengeInput,
  proof: ApprovalProof,
): boolean {
  const nonce = interaction.approval_nonce?.trim();
  const expiresAt = interaction.approval_expires_at?.trim();
  const actionSha256 = interaction.action_sha256?.trim();
  if (!nonce || !expiresAt || !actionSha256 || proof.nonce.trim() !== nonce) {
    return false;
  }
  const message = buildCanonicalApprovalMessage(
    sessionId,
    interaction.id,
    actionSha256,
    nonce,
    expiresAt,
  );
  const messageBytes = new TextEncoder().encode(message);
  try {
    return ed.verify(
      decodeBase64(proof.signature),
      messageBytes,
      decodeBase64(publicKeyB64),
    );
  } catch {
    return false;
  }
}

const cachedPublicIdentities = new Map<string, DeviceApprovalPublicIdentity>();

export function approvalIdentityStorageKeys(profileId?: string | null): {
  scope: string;
  metaKey: string;
  privKey: string;
} {
  const cleaned = (profileId ?? 'default')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const scope = cleaned || 'default';
  return {
    scope,
    metaKey: `${IDENTITY_META_KEY}_${scope}`,
    privKey: `${IDENTITY_PRIV_KEY}_${scope}`,
  };
}

function createDeviceId(scope: string, randomBytes?: Uint8Array): string {
  const bytes = randomBytes ?? ed.utils.randomSecretKey().slice(0, 8);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `aipa-${scope.slice(0, 12)}-${hex}`;
}

export async function clearProfileApprovalIdentity(profileId?: string | null): Promise<void> {
  const { scope, metaKey, privKey } = approvalIdentityStorageKeys(profileId);
  cachedPublicIdentities.delete(scope);
  try {
    const SecureStore = await import('expo-secure-store');
    await SecureStore.deleteItemAsync(metaKey);
    await SecureStore.deleteItemAsync(privKey);
  } catch {
    // Ignore deletion errors in non-native environments.
  }
}

export async function getOrCreateDeviceApprovalIdentity(
  profileId?: string | null,
): Promise<DeviceApprovalPublicIdentity> {
  const { scope, metaKey, privKey } = approvalIdentityStorageKeys(profileId);
  const cached = cachedPublicIdentities.get(scope);
  if (cached) {
    return cached;
  }
  try {
    const SecureStore = await import('expo-secure-store');
    const rawMeta = await SecureStore.getItemAsync(metaKey);
    if (rawMeta) {
      const parsed = JSON.parse(rawMeta) as Partial<DeviceApprovalPublicIdentity>;
      if (parsed.deviceId && parsed.publicKeyB64) {
        const identity = {
          deviceId: parsed.deviceId,
          publicKeyB64: parsed.publicKeyB64,
        };
        cachedPublicIdentities.set(scope, identity);
        return identity;
      }
    }
    const seed = await getSecureRandomBytes(32);
    const deviceBytes = await getSecureRandomBytes(8);
    const keys = generateApprovalKeyPair(seed);
    const publicIdentity: DeviceApprovalPublicIdentity = {
      deviceId: createDeviceId(scope, deviceBytes),
      publicKeyB64: keys.publicKeyB64,
    };
    await SecureStore.setItemAsync(privKey, keys.privateKeyB64, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      requireAuthentication: true,
      authenticationPrompt: BIOMETRIC_KEYCHAIN_PROMPT,
    });
    await SecureStore.setItemAsync(metaKey, JSON.stringify(publicIdentity), {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    cachedPublicIdentities.set(scope, publicIdentity);
    return publicIdentity;
  } catch {
    const seed = await getSecureRandomBytes(32);
    const deviceBytes = await getSecureRandomBytes(8);
    const keys = generateApprovalKeyPair(seed);
    const fallback: DeviceApprovalPublicIdentity = {
      deviceId: createDeviceId(scope, deviceBytes),
      publicKeyB64: keys.publicKeyB64,
    };
    cachedPublicIdentities.set(scope, fallback);
    return fallback;
  }
}

export async function signPendingInteraction(
  sessionId: string,
  interaction: ApprovalChallengeInput,
  profileId?: string | null,
): Promise<ApprovalProof | null> {
  if (
    !interaction.approval_nonce ||
    !interaction.approval_expires_at ||
    !interaction.action_sha256
  ) {
    return null;
  }
  const { privKey } = approvalIdentityStorageKeys(profileId);
  const publicIdentity = await getOrCreateDeviceApprovalIdentity(profileId);
  const SecureStore = await import('expo-secure-store');
  // Read the profile-scoped Ed25519 private key directly from OS Keychain with
  // hardware/biometric auth on every approval signature and never cache it in JS memory.
  const privateKeyB64 = await SecureStore.getItemAsync(privKey, {
    requireAuthentication: true,
    authenticationPrompt: BIOMETRIC_KEYCHAIN_PROMPT,
  });
  if (!privateKeyB64) {
    throw new Error('No se pudo leer la clave privada de aprobacion protegida por Face ID.');
  }
  return signApprovalChallengeWithKey(
    privateKeyB64,
    publicIdentity.deviceId,
    sessionId,
    interaction,
  );
}
