import type { AgentStatus } from '../../api/aipaClient';

export function formatProviderName(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return 'Agente';
  if (trimmed === 'copilot') return 'Copilot';
  if (trimmed === 'antigravity') return 'Antigravity';
  if (trimmed === 'claude') return 'Claude';
  if (trimmed === 'codex') return 'Codex';
  if (trimmed === 'custom') return 'Custom CLI';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Agent a new chat should start on: keep the user's choice while it is still connected,
 * otherwise fall back to the broker default, then to any connected agent.
 * Returns undefined when the broker exposes a single agent (no choice to make).
 */
export function resolveSelectedAgent(
  agents: AgentStatus[],
  current: string | null,
): string | undefined {
  if (agents.length < 2) return undefined;
  const connected = agents.filter((agent) => agent.connected);
  if (current && connected.some((agent) => agent.id === current)) return current;
  const preferred =
    connected.find((agent) => agent.default) ?? connected[0] ?? agents.find((a) => a.default);
  return (preferred ?? agents[0]).id;
}
