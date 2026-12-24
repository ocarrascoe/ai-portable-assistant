import * as Speech from 'expo-speech';

let cachedVoiceId: string | null | undefined;

function scoreVoice(voice: Speech.Voice): number {
  const lang = (voice.language || '').toLowerCase();
  if (!lang.startsWith('es')) return -1;
  const quality = String(voice.quality || '').toLowerCase();
  const id = (voice.identifier || '').toLowerCase();
  let score = lang === 'es-es' ? 20 : 10;
  if (quality.includes('enhanced') || id.includes('enhanced') || id.includes('premium')) {
    score += 100;
  }
  if (id.includes('siri') || id.includes('monica') || id.includes('jorge') || id.includes('paulina')) {
    score += 15;
  }
  return score;
}

/**
 * Picks the highest-quality Spanish voice installed on iOS (Enhanced/Premium preferred).
 */
export async function resolvePreferredSpanishVoiceId(): Promise<string | undefined> {
  if (cachedVoiceId !== undefined) {
    return cachedVoiceId ?? undefined;
  }
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    let best: Speech.Voice | null = null;
    let bestScore = -1;
    for (const voice of voices) {
      const score = scoreVoice(voice);
      if (score > bestScore) {
        bestScore = score;
        best = voice;
      }
    }
    cachedVoiceId = best?.identifier ?? null;
    return cachedVoiceId ?? undefined;
  } catch {
    cachedVoiceId = null;
    return undefined;
  }
}

export async function speakConcise(
  text: string,
  options?: { rate?: number; language?: string },
): Promise<void> {
  const clean = text.trim();
  if (!clean) return;
  const voice = await resolvePreferredSpanishVoiceId();
  Speech.stop();
  Speech.speak(clean, {
    language: options?.language ?? 'es-ES',
    rate: options?.rate ?? 1.02,
    ...(voice ? { voice } : {}),
  });
}

export function stopSpeech(): void {
  Speech.stop();
}
