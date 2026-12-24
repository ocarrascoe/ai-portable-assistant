import { Platform } from 'react-native';
import { profileStorageKey } from '../store/profileStorageKey';
import {
  MAX_VOICE_HISTORY_ITEMS,
  mergeVoiceClipEntry,
  type VoiceClipHistoryItem,
} from './voiceClipHelpers';

export * from './voiceClipHelpers';

const HISTORY_KEY_PREFIX = 'aipa_voice_clip_history_v2';

interface StoreLike {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, val: string) => Promise<void>;
}

async function getSecureStore(): Promise<StoreLike | null> {
  if (Platform.OS === 'web') return null;
  return import('expo-secure-store');
}

export async function loadVoiceClipHistory(profileId: string): Promise<VoiceClipHistoryItem[]> {
  const key = profileStorageKey(HISTORY_KEY_PREFIX, profileId);
  const store = await getSecureStore();
  if (!store?.getItemAsync) return [];
  const raw = await store.getItemAsync(key);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Voice history has an invalid format.');
  return parsed as VoiceClipHistoryItem[];
}

export async function saveVoiceClipHistory(profileId: string, items: VoiceClipHistoryItem[]): Promise<void> {
  const key = profileStorageKey(HISTORY_KEY_PREFIX, profileId);
  const store = await getSecureStore();
  if (!store?.setItemAsync) return;
  await store.setItemAsync(key, JSON.stringify(items.slice(0, MAX_VOICE_HISTORY_ITEMS)));
}

export async function recordVoiceClipHistory(
  profileId: string,
  entry: VoiceClipHistoryItem,
): Promise<VoiceClipHistoryItem[]> {
  const current = await loadVoiceClipHistory(profileId);
  const next = mergeVoiceClipEntry(current, entry);
  await saveVoiceClipHistory(profileId, next);
  return next;
}

export async function deleteVoiceClipHistory(profileId: string, id: string): Promise<VoiceClipHistoryItem[]> {
  const current = await loadVoiceClipHistory(profileId);
  const next = current.filter((item) => item.id !== id);
  await saveVoiceClipHistory(profileId, next);
  return next;
}
