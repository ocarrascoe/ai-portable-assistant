import { AgentConversationSummary, FaceState } from '../../types/aipa';

export type AgentArchetype = 'jarvis' | 'antigravity' | 'subagent';
export type AgentHierarchyRole = 'orchestrator' | 'sub_orchestrator' | 'specialist' | 'worker';
export type ModelTier =
  | 'helium'
  | 'hydrogen'
  | 'neon'
  | 'carbon'
  | 'orchestrator'
  | 'argon'
  | 'sonnet'
  | 'opus'
  | 'flash';

export interface OrbitalLinkItem {
  id: string;
  fromId: string;
  toId: string;
  color?: string;
  active?: boolean;
}

export interface OrbitalAgentItem {
  id: string;
  name: string;
  workspace: string;
  action: string;
  archetype: AgentArchetype;
  role?: AgentHierarchyRole;
  state: FaceState;
  hasQuestion?: boolean;
  model?: string;
  fromModel?: string;
  parentId?: string;
  isCompleting?: boolean;
  conversation?: AgentConversationSummary;
}

export function normalizeModelTier(raw?: string): ModelTier {
  const low = (raw || 'hydrogen').toLowerCase();
  if (low.includes('opus')) return 'opus';
  if (low.includes('sonnet') || low.includes('claude')) return 'sonnet';
  if (low.includes('orchestrator')) return 'orchestrator';
  if (low.includes('neon')) return 'neon';
  if (low.includes('carbon')) return 'carbon';
  if (low.includes('argon') || low === 'pro') return 'argon';
  if (low.includes('helium')) return 'helium';
  if (low.includes('hydrogen')) return 'hydrogen';
  if (low.includes('flash')) return 'flash';
  return 'hydrogen';
}

export function shortModelLabel(tier: ModelTier): string {
  switch (tier) {
    case 'helium':
      return 'Helium';
    case 'hydrogen':
      return 'Hydrogen 4';
    case 'neon':
      return 'Neon 4';
    case 'carbon':
      return 'Carbon 4';
    case 'orchestrator':
      return 'Orchestrator';
    case 'argon':
      return 'Argon 4';
    case 'sonnet':
      return 'Sonnet 5.5';
    case 'opus':
      return 'Opus 5.5';
    case 'flash':
      return 'Flash 3.8';
  }
}

export function getModelTierColor(tier: ModelTier): string {
  switch (tier) {
    case 'helium':
      return '#22d3ee';
    case 'hydrogen':
      return '#38bdf8';
    case 'neon':
      return '#2dd4bf';
    case 'carbon':
      return '#818cf8';
    case 'orchestrator':
      return '#a855f7';
    case 'argon':
      return '#c084fc';
    case 'sonnet':
      return '#fb923c';
    case 'opus':
      return '#f43f5e';
    case 'flash':
      return '#64748b';
  }
}

export function getSizeForRole(role?: AgentHierarchyRole, total: number = 1): number {
  if (role === 'sub_orchestrator') return 74;
  if (role === 'specialist') return 64;
  if (role === 'worker') return 54;
  return total > 2 ? 60 : 66;
}
