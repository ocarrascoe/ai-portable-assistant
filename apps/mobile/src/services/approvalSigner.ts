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

export interface DeviceApprovalIdentity {
  deviceId: string;
  publicKeyB64: string;
  privateKeyB64: string;
}

const IDENTITY_STORE_KEY = 'aipa_device_approval_identity_v1';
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

export function generateApprovalKeyPair(): { privateKeyB64: string; publicKeyB64: string } {
  const { secretKey, publicKey } = ed.keygen();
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

let cachedIdentity: DeviceApprovalIdentity | null = null;

function createDeviceId(): string {
  const randomBytes = ed.utils.randomSecretKey().slice(0, 8);
  const hex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `aipa-mobile-${hex}`;
}

export async function getOrCreateDeviceApprovalIdentity(): Promise<DeviceApprovalIdentity> {
  if (cachedIdentity) {
    return cachedIdentity;
  }
  try {
    const SecureStore = await import('expo-secure-store');
    const raw = await SecureStore.getItemAsync(IDENTITY_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DeviceApprovalIdentity>;
      if (parsed.deviceId && parsed.publicKeyB64 && parsed.privateKeyB64) {
        cachedIdentity = {
          deviceId: parsed.deviceId,
          publicKeyB64: parsed.publicKeyB64,
          privateKeyB64: parsed.privateKeyB64,
        };
        return cachedIdentity;
      }
    }
    const keys = generateApprovalKeyPair();
    const created: DeviceApprovalIdentity = {
      deviceId: createDeviceId(),
      publicKeyB64: keys.publicKeyB64,
      privateKeyB64: keys.privateKeyB64,
    };
    await SecureStore.setItemAsync(IDENTITY_STORE_KEY, JSON.stringify(created), {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    cachedIdentity = created;
    return created;
  } catch {
    const keys = generateApprovalKeyPair();
    cachedIdentity = {
      deviceId: createDeviceId(),
      publicKeyB64: keys.publicKeyB64,
      privateKeyB64: keys.privateKeyB64,
    };
    return cachedIdentity;
  }
}

export async function signPendingInteraction(
  sessionId: string,
  interaction: ApprovalChallengeInput,
): Promise<ApprovalProof | null> {
  if (
    !interaction.approval_nonce ||
    !interaction.approval_expires_at ||
    !interaction.action_sha256
  ) {
    return null;
  }
  const identity = await getOrCreateDeviceApprovalIdentity();
  return signApprovalChallengeWithKey(
    identity.privateKeyB64,
    identity.deviceId,
    sessionId,
    interaction,
  );
}
