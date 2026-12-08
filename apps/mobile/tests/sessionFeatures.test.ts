import { describe, expect, it } from 'vitest';
import {
  AgentSessionSchema,
  DiagnosticsResponseSchema,
  NotificationHistoryResponseSchema,
  QuotaResponseSchema,
  TranscriptResponseSchema,
  WorkspacesListResponseSchema,
} from '../src/api/aipaClient';
import {
  computeSessionFilterCounts,
  filterAndOrderSessions,
} from '../src/components/sessions/sessionOrdering';
import {
  DEFAULT_QUICK_PROMPTS,
  removeQuickPrompt,
  toggleQuickPromptMode,
  upsertQuickPrompt,
} from '../src/services/quickPromptsHelpers';
import { formatRelativeTime } from '../src/utils/formatTime';
import { mergeVoiceClipEntry } from '../src/voice/voiceClipHelpers';

describe('session features helpers and schemas', () => {
  it('parses session metadata, model, and paginated transcript responses', () => {
    const sess = AgentSessionSchema.parse({
      id: 'sess-a',
      title: 'AIPA',
      workspace: '/workspace/demo-app',
      status: 'running',
      provider: 'antigravity',
      step_count: 19815,
      model: 'hydrogen',
      is_subagent: false,
    });
    expect(sess.step_count).toBe(19815);
    expect(sess.model).toBe('hydrogen');

    const tr = TranscriptResponseSchema.parse({
      session_id: 'sess-a',
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          content: 'Listo',
          timestamp: '2026-12-08T01:00:00Z',
          step_type: 'QUESTION',
          question_data: {
            question: 'Continuar?',
            options: ['Si', 'No'],
            is_multi_select: false,
          },
        },
      ],
      total_count: 42,
      has_more: true,
      is_running: true,
      current_action: 'Ejecutando pruebas...',
    });
    expect(tr.total_count).toBe(42);
    expect(tr.has_more).toBe(true);
    expect(tr.messages[0]?.question_data?.options).toEqual(['Si', 'No']);
  });

  it('upserts, toggles mode, and removes quick prompt chips', () => {
    const added = upsertQuickPrompt(DEFAULT_QUICK_PROMPTS, {
      id: 'qp-custom',
      label: 'Lint',
      prompt: 'Corre linter',
      mode: 'send',
    });
    expect(added.some((c) => c.id === 'qp-custom')).toBe(true);

    const toggled = toggleQuickPromptMode(added, 'qp-custom');
    expect(toggled.find((c) => c.id === 'qp-custom')?.mode).toBe('insert');

    const removed = removeQuickPrompt(toggled, 'qp-custom');
    expect(removed).toHaveLength(DEFAULT_QUICK_PROMPTS.length);
  });

  it('deduplicates and caps voice clip history entries', () => {
    const first = mergeVoiceClipEntry([], {
      id: 'v1',
      conversationId: 'c1',
      text: 'hola',
      status: 'failed',
      createdAt: '2026-12-08T01:00:00Z',
    });
    const updated = mergeVoiceClipEntry(first, {
      id: 'v1',
      conversationId: 'c1',
      text: 'hola',
      status: 'sent',
      createdAt: '2026-12-08T01:00:05Z',
    });
    expect(updated).toHaveLength(1);
    expect(updated[0]?.status).toBe('sent');
  });

  it('parses notification history, diagnostics, and workspace payloads', () => {
    const hist = NotificationHistoryResponseSchema.parse({
      items: [
        {
          id: 'evt-1',
          conversation_id: 'c-1',
          title: 'Build OK',
          workspace: 'ai-portable-assistant',
          kind: 'completion',
          summary: 'Compilacion finalizada',
          created_at: '2026-12-08T02:00:00Z',
          read: false,
        },
      ],
      unread_count: 1,
      total_count: 1,
    });
    expect(hist.unread_count).toBe(1);

    const diag = DiagnosticsResponseSchema.parse({
      status: 'ok',
      profile: 'personal',
      uptime_seconds: 120,
      network: {
        lan_ip: '192.168.0.21',
        tailscale: { installed: true, running: true, ip: '100.64.0.10' },
      },
      launchd: { label: 'dev.aipa.broker', installed: true, active: true, state: 'running' },
      agent: { provider: 'antigravity', connected: true },
      push: { token_count: 1, tokens_preview: ['iPhone (***abc123)'], ntfy_configured: true },
    });
    expect(diag.network.tailscale.ip).toBe('100.64.0.10');

    const ws = WorkspacesListResponseSchema.parse({
      workspaces: [{ name: 'ai-portable-assistant', path: '/workspace/ai-portable-assistant' }],
    });
    expect(ws.workspaces).toHaveLength(1);
  });

  it('orders sessions with previews, pins, and archived filters and formats relative time', () => {
    const quota = QuotaResponseSchema.parse({
      available: true,
      plan_name: 'Pro',
      models: [
        {
          id: 'gemini-4-hydrogen',
          name: 'Hydrogen 4',
          badge: 'Predilecto',
          remaining_percent: 84,
          reset_in_human: '2h 15m',
          is_preferred: true,
        },
      ],
    });
    expect(quota.models[0]?.remaining_percent).toBe(84);

    const sessions = [
      AgentSessionSchema.parse({
        id: 's1',
        title: 'Normal',
        workspace: '/tmp/repo',
        status: 'idle',
        provider: 'antigravity',
        preview: 'Descripcion legible del avance',
        updated_at: '2026-12-08T12:00:00Z',
      }),
      AgentSessionSchema.parse({
        id: 's2',
        title: 'Archivada',
        workspace: '/tmp/repo',
        status: 'idle',
        provider: 'antigravity',
        archived: true,
        updated_at: '2026-12-08T13:00:00Z',
      }),
      AgentSessionSchema.parse({
        id: 's3',
        title: 'Fijada Servidor',
        workspace: '/tmp/repo',
        status: 'idle',
        provider: 'copilot',
        pinned: true,
        updated_at: '2026-12-08T10:00:00Z',
      }),
    ];

    const counts = computeSessionFilterCounts(sessions, 'primary', []);
    expect(counts.primary).toBe(2);
    expect(counts.archived).toBe(1);
    expect(counts.pinned).toBe(1);

    const visibleDefault = filterAndOrderSessions(sessions, {
      scope: 'primary',
      filter: 'all',
      pinnedIds: [],
    });
    expect(visibleDefault.map((s) => s.id)).toEqual(['s3', 's1']);
    expect(visibleDefault[1]?.preview).toBe('Descripcion legible del avance');

    const visibleArchived = filterAndOrderSessions(sessions, {
      scope: 'primary',
      filter: 'archived',
      pinnedIds: [],
    });
    expect(visibleArchived.map((s) => s.id)).toEqual(['s2']);
    expect(formatRelativeTime(new Date().toISOString())).toBe('Ahora');
  });
});
