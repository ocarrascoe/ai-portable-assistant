export type QuickPromptMode = 'insert' | 'send';

export interface QuickPromptChip {
  id: string;
  label: string;
  prompt: string;
  mode: QuickPromptMode;
}

export const MAX_QUICK_PROMPTS = 10;

export const DEFAULT_QUICK_PROMPTS: QuickPromptChip[] = [
  {
    id: 'qp-status',
    label: 'Estado actual',
    prompt: 'Resumeme el estado actual y que falta para cerrar la tarea.',
    mode: 'send',
  },
  {
    id: 'qp-tests',
    label: 'Corre tests',
    prompt: 'Ejecuta los tests y verifica que todo pase limpio.',
    mode: 'send',
  },
  {
    id: 'qp-fix',
    label: 'Revisa errores',
    prompt: 'Revisa los errores recientes y propon la correccion minima segura.',
    mode: 'insert',
  },
  {
    id: 'qp-sync',
    label: 'Cierra y Notion',
    prompt: 'Verifica cambios, actualiza ROADMAP.md y sincroniza con Notion.',
    mode: 'send',
  },
];

export function sanitizeQuickPrompt(raw: Partial<QuickPromptChip>): QuickPromptChip | null {
  const label = (raw.label || '').trim().slice(0, 32);
  const prompt = (raw.prompt || '').trim().slice(0, 500);
  if (!label || !prompt) return null;
  const mode: QuickPromptMode = raw.mode === 'insert' ? 'insert' : 'send';
  const id = (raw.id || '').trim() || `qp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return { id, label, prompt, mode };
}

export function upsertQuickPrompt(
  list: QuickPromptChip[],
  incoming: Partial<QuickPromptChip>,
): QuickPromptChip[] {
  const valid = sanitizeQuickPrompt(incoming);
  if (!valid) return list;
  const idx = list.findIndex((c) => c.id === valid.id);
  if (idx >= 0) {
    const copy = [...list];
    copy[idx] = valid;
    return copy;
  }
  return [...list, valid].slice(0, MAX_QUICK_PROMPTS);
}

export function removeQuickPrompt(list: QuickPromptChip[], id: string): QuickPromptChip[] {
  return list.filter((c) => c.id !== id);
}

export function toggleQuickPromptMode(list: QuickPromptChip[], id: string): QuickPromptChip[] {
  return list.map((c) =>
    c.id === id ? { ...c, mode: c.mode === 'send' ? 'insert' : 'send' } : c,
  );
}
