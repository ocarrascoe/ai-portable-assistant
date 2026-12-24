import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => storage.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { storage.set(key, value); },
}));

import {
  deleteVoiceClipHistory,
  loadVoiceClipHistory,
  recordVoiceClipHistory,
} from '../src/voice/voiceClipHistory';
import { loadQuickPrompts, saveQuickPrompts } from '../src/services/quickPromptsStore';

describe('profile-scoped voice history', () => {
  beforeEach(() => storage.clear());

  it('keeps histories separate even for identical conversation IDs', async () => {
    const clip = {
      id: 'clip', conversationId: 'same', text: 'work', status: 'sent' as const,
      createdAt: '2026-12-07T00:00:00Z',
    };
    storage.set('aipa_voice_clip_history_v1', JSON.stringify([clip]));
    expect(await loadVoiceClipHistory('work')).toEqual([]);
    await recordVoiceClipHistory('work', clip);
    await recordVoiceClipHistory('personal', { ...clip, text: 'personal' });
    expect((await loadVoiceClipHistory('work'))[0].text).toBe('work');
    expect((await loadVoiceClipHistory('personal'))[0].text).toBe('personal');
    await deleteVoiceClipHistory('work', clip.id);
    expect(await loadVoiceClipHistory('work')).toEqual([]);
    expect((await loadVoiceClipHistory('personal'))[0].text).toBe('personal');
    expect(storage.has('aipa_voice_clip_history_v1')).toBe(true);
  });

  it('does not expose custom quick prompts to another profile or migrate legacy prompts', async () => {
    const prompts = [{ id: 'work', label: 'Work', prompt: 'Private work prompt', mode: 'insert' as const }];
    storage.set('aipa_quick_prompts_v1', JSON.stringify(prompts));
    await saveQuickPrompts('work', prompts);
    expect(await loadQuickPrompts('work')).toEqual(prompts);
    expect(await loadQuickPrompts('personal')).not.toContainEqual(prompts[0]);
    expect(storage.has('aipa_quick_prompts_v1')).toBe(true);
  });
});
