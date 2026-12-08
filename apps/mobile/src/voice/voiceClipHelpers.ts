export interface VoiceClipHistoryItem {
  id: string;
  conversationId: string;
  text: string;
  audioUri?: string;
  status: 'sent' | 'failed';
  error?: string;
  createdAt: string;
}

export const MAX_VOICE_HISTORY_ITEMS = 12;

export function mergeVoiceClipEntry(
  list: VoiceClipHistoryItem[],
  entry: VoiceClipHistoryItem,
): VoiceClipHistoryItem[] {
  const filtered = list.filter((item) => item.id !== entry.id);
  return [entry, ...filtered].slice(0, MAX_VOICE_HISTORY_ITEMS);
}
