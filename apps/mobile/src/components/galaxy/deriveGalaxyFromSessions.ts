import { AgentSession, PendingInteraction } from '../../api/aipaClient';
import { AgentConversationSummary, FaceState } from '../../types/aipa';
import { OrbitalAgentItem } from './galaxyTypes';

function shortWorkspaceName(rawWorkspace: string): string {
  const cleaned = rawWorkspace.replace(/\/+$/, '');
  const parts = cleaned.split('/').filter(Boolean);
  return parts[parts.length - 1] || rawWorkspace || 'workspace';
}

export function toConversationSummary(session: AgentSession): AgentConversationSummary {
  const pendingTitle = session.pending_interactions[0]?.title;
  return {
    id: session.id,
    title: session.title || 'Sesion de Agente',
    workspace: shortWorkspaceName(session.workspace),
    status: session.status,
    step_count: session.pending_interactions.length,
    preview: session.preview || pendingTitle || shortWorkspaceName(session.workspace),
    last_modified: session.updated_at,
  };
}

export interface DerivedGalaxyState {
  anchorSession: AgentSession | null;
  orbitalSatellites: OrbitalAgentItem[];
  effectiveFaceState: FaceState;
  effectiveStatusMessage: string;
  isAgentWorking: boolean;
  runningCount: number;
  waitingCount: number;
}

export function deriveGalaxyFromSessions(input: {
  sessions: AgentSession[];
  approvals: Array<{ session: AgentSession; interaction: PendingInteraction }>;
  anchorSessionId?: string | null;
  assistantName?: string;
  isVoiceRecording: boolean;
  isTranscribing: boolean;
  isConnected: boolean;
  statusMessage?: string;
}): DerivedGalaxyState {
  const {
    sessions,
    approvals,
    anchorSessionId,
    assistantName = 'AIPA',
    isVoiceRecording,
    isTranscribing,
    isConnected,
    statusMessage,
  } = input;
  const approvalSessionIds = new Set(approvals.map((a) => a.session.id));
  const anchorSession =
    (anchorSessionId ? sessions.find((s) => s.id === anchorSessionId) : null) ??
    sessions.find((s) => !s.is_subagent) ??
    null;

  // Only actively running or waiting sessions (excluding the anchor session itself) orbit the core.
  const activeSatSessions = sessions.filter((s) => {
    if (anchorSession && s.id === anchorSession.id) return false;
    return (
      s.status === 'running' ||
      s.status === 'waiting' ||
      s.pending_interactions.length > 0 ||
      approvalSessionIds.has(s.id)
    );
  });

  const orbitalSatellites: OrbitalAgentItem[] = activeSatSessions.slice(0, 6).map((session) => {
    const hasPending =
      session.pending_interactions.length > 0 ||
      session.status === 'waiting' ||
      approvalSessionIds.has(session.id);
    const isWorking = session.status === 'running';
    const satState: FaceState = hasPending ? 'WAITING' : isWorking ? 'WORKING' : 'IDLE';
    return {
      id: session.id,
      name: session.title || 'Sesion',
      workspace: shortWorkspaceName(session.workspace),
      action: hasPending ? 'Esperando aprobacion' : 'Ejecutando',
      archetype: session.is_subagent
        ? 'subagent'
        : session.provider === 'antigravity'
          ? 'antigravity'
          : 'subagent',
      role: session.is_subagent ? 'worker' : 'specialist',
      state: satState,
      hasQuestion: hasPending,
      model: session.model ?? undefined,
      conversation: toConversationSummary(session),
    };
  });

  const runningCount = sessions.filter((s) => s.status === 'running').length;
  const waitingCount = approvals.length;
  const anchorRunning = anchorSession?.status === 'running';
  const anchorWaiting =
    anchorSession?.status === 'waiting' || (anchorSession?.pending_interactions.length ?? 0) > 0;
  const isAgentWorking = runningCount > 0 || waitingCount > 0;

  let effectiveFaceState: FaceState = 'IDLE';
  let effectiveStatusMessage = statusMessage || `${assistantName} listo y en espera`;

  if (isVoiceRecording) {
    effectiveFaceState = 'LISTENING';
    effectiveStatusMessage = anchorSession
      ? `Dictando para ${anchorSession.title}...`
      : 'Escuchando comando...';
  } else if (isTranscribing) {
    effectiveFaceState = 'THINKING';
    effectiveStatusMessage = 'Transcribiendo audio local...';
  } else if (!isConnected) {
    effectiveFaceState = 'ERROR';
    effectiveStatusMessage = statusMessage || 'Sin conexion con broker';
  } else if (anchorWaiting || waitingCount > 0) {
    effectiveFaceState = 'WAITING';
    effectiveStatusMessage = `${waitingCount} aprobacion(es) pendiente(s)`;
  } else if (anchorRunning || runningCount > 0) {
    effectiveFaceState = 'WORKING';
    const firstActive = anchorRunning ? anchorSession : activeSatSessions[0];
    effectiveStatusMessage = firstActive
      ? `${firstActive.title} (${shortWorkspaceName(firstActive.workspace)})`
      : `${runningCount} agente(s) trabajando`;
  }

  return {
    anchorSession,
    orbitalSatellites,
    effectiveFaceState,
    effectiveStatusMessage,
    isAgentWorking,
    runningCount,
    waitingCount,
  };
}
