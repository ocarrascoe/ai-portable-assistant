import { Platform } from 'react-native';
import {
  MAX_VOICE_HISTORY_ITEMS,
  mergeVoiceClipEntry,
  type VoiceClipHistoryItem,
} from './voiceClipHelpers';

export * from './voiceClipHelpers';

const HISTORY_KEY = 'aipa_voice_clip_history_v1';

interface StoreLike {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, val: string) => Promise<void>;
}

function getSecureStore(): StoreLike | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-secure-store') as StoreLike;
  } catch {
    return null;
  }
}

export async function loadVoiceClipHistory(): Promise<VoiceClipHistoryItem[]> {
  const store = getSecureStore();
  if (!store?.getItemAsync) return [];
  try {
    const raw = await store.getItemAsync(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VoiceClipHistoryItem[]) : [];
  } catch {
    return [];
  }
}

export async function saveVoiceClipHistory(items: VoiceClipHistoryItem[]): Promise<void> {
  const store = getSecureStore();
  if (!store?.setItemAsync) return;
  try {
    await store.setItemAsync(
      HISTORY_KEY,
      JSON.stringify(items.slice(0, MAX_VOICE_HISTORY_ITEMS)),
    );
  } catch {
    // Ignore storage failures cleanly.
  }
}

export async function recordVoiceClipHistory(
  entry: VoiceClipHistoryItem,
): Promise<VoiceClipHistoryItem[]> {
  const current = await loadVoiceClipHistory();
  const next = mergeVoiceClipEntry(current, entry);
  await saveVoiceClipHistory(next);
  return next;
}

export async function deleteVoiceClipHistory(id: string): Promise<VoiceClipHistoryItem[]> {
  const current = await loadVoiceClipHistory();
  const next = current.filter((item) => item.id !== id);
  await saveVoiceClipHistory(next);
  return next;
}
