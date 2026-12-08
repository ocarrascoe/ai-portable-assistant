import { describe, expect, it } from 'vitest';
import { type AgentSession } from '../src/api/aipaClient';
import { deriveGalaxyFromSessions } from '../src/components/galaxy/deriveGalaxyFromSessions';
import { filterAndOrderSessions } from '../src/components/sessions/sessionOrdering';
import { createProfileStore } from '../src/store/useProfileStore';
import { computeAnimationBudget } from '../src/theme/batterySaverPolicy';

function makeSession(overrides: Partial<AgentSession>): AgentSession {
  return {
    id: 'sess-1',
    title: 'Refactor core',
    workspace: '/workspace/ai-portable-assistant',
    status: 'idle',
    provider: 'antigravity',
    pending_interactions: [],
    updated_at: '2026-12-08T01:00:00Z',
    is_subagent: false,
    parent_session_id: null,
    step_count: 0,
    pinned: false,
    archived: false,
    ...overrides,
  };
}

describe('deriveGalaxyFromSessions', () => {
  it('never orbits idle sessions and excludes the anchor session from satellites', () => {
    const anchor = makeSession({ id: 'anchor-1', title: 'AIPA', status: 'idle' });
    const idlePrimary = makeSession({ id: 'idle-1', title: 'Idle One', status: 'idle' });
    const idleSubagent = makeSession({
      id: 'sub-1',
      title: 'Subagent Idle',
      status: 'idle',
      is_subagent: true,
    });

    const whenIdle = deriveGalaxyFromSessions({
      sessions: [anchor, idlePrimary, idleSubagent],
      approvals: [],
      anchorSessionId: 'anchor-1',
      assistantName: 'Atlas',
      isVoiceRecording: false,
      isTranscribing: false,
      isConnected: true,
    });

    expect(whenIdle.anchorSession?.id).toBe('anchor-1');
    expect(whenIdle.orbitalSatellites).toHaveLength(0);
    expect(whenIdle.effectiveFaceState).toBe('IDLE');
    expect(whenIdle.effectiveStatusMessage).toBe('Atlas listo y en espera');
    expect(whenIdle.effectiveStatusMessage).not.toContain('Ancla:');

    const activeWorker = makeSession({ id: 'run-1', title: 'Active Task', status: 'running' });
    const waitingWorker = makeSession({
      id: 'wait-1',
      title: 'Pending Task',
      status: 'waiting',
      pending_interactions: [
        {
          id: 'int-1',
          kind: 'command',
          title: 'Run cargo test',
          command: 'cargo test',
          risk_level: 'medium',
          questions: [],
        },
      ],
    });

    const whenActive = deriveGalaxyFromSessions({
      sessions: [anchor, idlePrimary, activeWorker, waitingWorker],
      approvals: [
        {
          session: waitingWorker,
          interaction: waitingWorker.pending_interactions[0],
        },
      ],
      anchorSessionId: 'anchor-1',
      isVoiceRecording: false,
      isTranscribing: false,
      isConnected: true,
    });

    expect(whenActive.orbitalSatellites).toHaveLength(2);
    expect(whenActive.orbitalSatellites.map((s) => s.id)).toEqual(['run-1', 'wait-1']);
    expect(whenActive.effectiveFaceState).toBe('WAITING');
  });

  it('elevates voice capture and transcription states cleanly', () => {
    const listening = deriveGalaxyFromSessions({
      sessions: [],
      approvals: [],
      isVoiceRecording: true,
      isTranscribing: false,
      isConnected: true,
    });
    expect(listening.effectiveFaceState).toBe('LISTENING');

    const transcribing = deriveGalaxyFromSessions({
      sessions: [],
      approvals: [],
      isVoiceRecording: false,
      isTranscribing: true,
      isConnected: true,
    });
    expect(transcribing.effectiveFaceState).toBe('THINKING');
  });
});

describe('filterAndOrderSessions', () => {
  it('hides irrelevant subagents in primary scope and orders anchor then pinned first', () => {
    const anchor = makeSession({
      id: 'anchor-1',
      title: 'Anchor Chat',
      updated_at: '2026-12-08T00:00:00Z',
    });
    const pinnedOld = makeSession({
      id: 'pin-1',
      title: 'Pinned Chat',
      updated_at: '2026-12-07T00:00:00Z',
    });
    const recentPrimary = makeSession({
      id: 'recent-1',
      title: 'Recent Chat',
      updated_at: '2026-12-08T01:30:00Z',
    });
    const subagent = makeSession({
      id: 'sub-1',
      title: 'Hidden Subagent',
      is_subagent: true,
      updated_at: '2026-12-08T01:40:00Z',
    });

    const ordered = filterAndOrderSessions(
      [subagent, recentPrimary, pinnedOld, anchor],
      {
        scope: 'primary',
        filter: 'all',
        pinnedIds: ['pin-1'],
        anchorSessionId: 'anchor-1',
      },
    );

    expect(ordered.map((s) => s.id)).toEqual(['anchor-1', 'pin-1', 'recent-1']);

    const subOnly = filterAndOrderSessions(
      [subagent, recentPrimary, pinnedOld, anchor],
      {
        scope: 'subagents',
        filter: 'all',
        pinnedIds: ['pin-1'],
        anchorSessionId: 'anchor-1',
      },
    );
    expect(subOnly.map((s) => s.id)).toEqual(['sub-1']);
  });
});

describe('profile anchor, pinning, and theme preference', () => {
  it('saves anchorSessionId and toggles pinnedSessionIds in order', () => {
    const store = createProfileStore();
    store.getState().saveVerifiedProfile({
      id: 'p1',
      label: 'Personal',
      brokerUrl: 'http://127.0.0.1:8765',
      token: 'tok',
      profile: 'personal',
      agentProvider: 'antigravity',
      trackerProvider: 'none',
      anchorSessionId: 'anchor-1',
      pairedAt: '2026-12-08T01:00:00Z',
    });
    expect(store.getState().profiles[0].anchorSessionId).toBe('anchor-1');

    store.getState().setProfileAnchorSession('p1', 'anchor-2');
    expect(store.getState().profiles[0].anchorSessionId).toBe('anchor-2');

    store.getState().togglePinSession('s1');
    store.getState().togglePinSession('s2');
    expect(store.getState().pinnedSessionIds).toEqual(['s2', 's1']);
    store.getState().togglePinSession('s2');
    expect(store.getState().pinnedSessionIds).toEqual(['s1']);

    store.getState().setThemePreference('auto');
    expect(store.getState().themePreference).toBe('auto');

    const fullBudget = computeAnimationBudget({
      mode: 'auto',
      isAppActive: true,
      hasActiveAgents: true,
    });
    expect(fullBudget.tier).toBe('full');
  });
});
