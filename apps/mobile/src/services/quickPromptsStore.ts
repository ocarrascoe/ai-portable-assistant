import { Platform } from 'react-native';
import { profileStorageKey } from '../store/profileStorageKey';
import {
  DEFAULT_QUICK_PROMPTS,
  type QuickPromptChip,
  sanitizeQuickPrompt,
} from './quickPromptsHelpers';

export * from './quickPromptsHelpers';

const STORAGE_KEY = 'aipa_quick_prompts_v2';

interface StoreLike {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, val: string) => Promise<void>;
}

async function getSecureStore(): Promise<StoreLike | null> {
  if (Platform.OS === 'web') return null;
  return import('expo-secure-store');
}

export async function loadQuickPrompts(profileId: string): Promise<QuickPromptChip[]> {
  const key = profileStorageKey(STORAGE_KEY, profileId);
  const store = await getSecureStore();
  if (!store?.getItemAsync) return DEFAULT_QUICK_PROMPTS;
  const raw = await store.getItemAsync(key);
  if (!raw) return DEFAULT_QUICK_PROMPTS;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Quick prompts have an invalid format.');
  const valid = parsed
    .map((item) => sanitizeQuickPrompt((item ?? {}) as Partial<QuickPromptChip>))
    .filter((c): c is QuickPromptChip => Boolean(c));
  return valid.length > 0 ? valid : DEFAULT_QUICK_PROMPTS;
}

export async function saveQuickPrompts(profileId: string, list: QuickPromptChip[]): Promise<void> {
  const key = profileStorageKey(STORAGE_KEY, profileId);
  const store = await getSecureStore();
  if (!store?.setItemAsync) return;
  await store.setItemAsync(key, JSON.stringify(list));
}
