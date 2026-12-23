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
    id: 'qp-pr-comments',
    label: 'Revisar PR',
    prompt:
      'Revisa los comentarios del PR actual, aplica el fix para cada comentario, responde explicando el cambio aplicado y haz push cuando pasen los tests.',
    mode: 'insert',
  },
  {
    id: 'qp-jira-split',
    label: 'Jira a Notion',
    prompt:
      'Toma la tarjeta actual de Jira, desglosala en subtareas atomicas en Notion y propone empezar por la primera.',
    mode: 'insert',
  },
  {
    id: 'qp-jira-done',
    label: 'Jira a Done',
    prompt:
      'Verifica que los tests pasen, resume los cambios y mueve la tarjeta de Jira correspondiente a Done.',
    mode: 'insert',
  },
  {
    id: 'qp-audit',
    label: 'Auditar diff',
    prompt:
      'Revisa el diff actual en busca de bugs, huecos de seguridad o duplicaciones antes de hacer commit.',
    mode: 'send',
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
