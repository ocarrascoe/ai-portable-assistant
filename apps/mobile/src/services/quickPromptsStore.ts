import { Platform } from 'react-native';
import {
  DEFAULT_QUICK_PROMPTS,
  type QuickPromptChip,
  sanitizeQuickPrompt,
} from './quickPromptsHelpers';

export * from './quickPromptsHelpers';

const STORAGE_KEY = 'aipa_quick_prompts_v1';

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

export async function loadQuickPrompts(): Promise<QuickPromptChip[]> {
  const store = getSecureStore();
  if (!store?.getItemAsync) return DEFAULT_QUICK_PROMPTS;
  try {
    const raw = await store.getItemAsync(STORAGE_KEY);
    if (!raw) return DEFAULT_QUICK_PROMPTS;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_QUICK_PROMPTS;
    const valid = parsed
      .map((item) => sanitizeQuickPrompt((item ?? {}) as Partial<QuickPromptChip>))
      .filter((c): c is QuickPromptChip => Boolean(c));
    return valid.length > 0 ? valid : DEFAULT_QUICK_PROMPTS;
  } catch {
    return DEFAULT_QUICK_PROMPTS;
  }
}

export async function saveQuickPrompts(list: QuickPromptChip[]): Promise<void> {
  const store = getSecureStore();
  if (!store?.setItemAsync) return;
  try {
    await store.setItemAsync(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore persistence write errors cleanly.
  }
}
