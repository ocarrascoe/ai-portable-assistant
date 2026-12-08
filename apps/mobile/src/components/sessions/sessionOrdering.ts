import { AgentSession } from '../../api/aipaClient';

export type SessionScopeFilter = 'primary' | 'subagents' | 'all';
export type SessionStatusFilter = 'all' | 'active' | 'waiting' | 'pinned' | 'archived';

export interface SessionFilterCounts {
  primary: number;
  subagents: number;
  all: number;
  active: number;
  waiting: number;
  pinned: number;
  archived: number;
}

export function computeSessionFilterCounts(
  sessions: AgentSession[],
  scope: SessionScopeFilter,
  pinnedIds: string[],
  anchorSessionId?: string | null,
): SessionFilterCounts {
  const pinnedSet = new Set(pinnedIds);
  const isPinnedSession = (s: AgentSession) => Boolean(s.pinned || pinnedSet.has(s.id));
  const matchesScope = (item: AgentSession): boolean => {
    if (scope === 'primary') {
      return !item.is_subagent || item.id === anchorSessionId || isPinnedSession(item);
    }
    if (scope === 'subagents') return item.is_subagent;
    return true;
  };
  const scoped = sessions.filter(matchesScope);
  const activeScoped = scoped.filter((s) => !s.archived);

  return {
    primary: sessions.filter(
      (s) => !s.archived && (!s.is_subagent || s.id === anchorSessionId || isPinnedSession(s)),
    ).length,
    subagents: sessions.filter((s) => !s.archived && s.is_subagent).length,
    all: sessions.filter((s) => !s.archived).length,
    active: activeScoped.filter((s) => s.status === 'running').length,
    waiting: activeScoped.filter(
      (s) => s.status === 'waiting' || s.pending_interactions.length > 0,
    ).length,
    pinned: activeScoped.filter((s) => isPinnedSession(s) || s.id === anchorSessionId).length,
    archived: scoped.filter((s) => Boolean(s.archived)).length,
  };
}

export function filterAndOrderSessions(
  sessions: AgentSession[],
  options: {
    scope: SessionScopeFilter;
    filter: SessionStatusFilter;
    pinnedIds: string[];
    anchorSessionId?: string | null;
    searchQuery?: string;
  },
): AgentSession[] {
  const { scope, filter, pinnedIds, anchorSessionId, searchQuery = '' } = options;
  const pinnedRank = new Map<string, number>();
  pinnedIds.forEach((id, idx) => pinnedRank.set(id, idx));
  const query = searchQuery.trim().toLowerCase();

  const filtered = sessions.filter((item) => {
    const isPinned = pinnedRank.has(item.id) || Boolean(item.pinned);
    const isAnchor = item.id === anchorSessionId;
    const isArchived = Boolean(item.archived);

    if (filter === 'archived') {
      if (!isArchived) return false;
    } else if (isArchived) {
      return false;
    }

    if (scope === 'primary' && item.is_subagent && !isPinned && !isAnchor) {
      return false;
    }
    if (scope === 'subagents' && !item.is_subagent) {
      return false;
    }

    if (filter === 'active' && item.status !== 'running') return false;
    if (filter === 'waiting' && item.status !== 'waiting' && item.pending_interactions.length === 0) {
      return false;
    }
    if (filter === 'pinned' && !isPinned && !isAnchor) return false;

    if (query) {
      const hay = `${item.title} ${item.preview ?? ''} ${item.workspace} ${item.provider}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    const aAnchor = a.id === anchorSessionId ? 0 : 1;
    const bAnchor = b.id === anchorSessionId ? 0 : 1;
    if (aAnchor !== bAnchor) return aAnchor - bAnchor;

    const aPinRank = pinnedRank.get(a.id);
    const bPinRank = pinnedRank.get(b.id);
    const aPinned = aPinRank !== undefined || Boolean(a.pinned);
    const bPinned = bPinRank !== undefined || Boolean(b.pinned);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (aPinRank !== undefined && bPinRank !== undefined && aPinRank !== bPinRank) {
      return aPinRank - bPinRank;
    }

    const aBusy = a.status === 'running' || a.status === 'waiting' ? 0 : 1;
    const bBusy = b.status === 'running' || b.status === 'waiting' ? 0 : 1;
    if (aBusy !== bBusy) return aBusy - bBusy;

    return b.updated_at.localeCompare(a.updated_at);
  });
}
