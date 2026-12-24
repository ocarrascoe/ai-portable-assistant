import type { WatchSyncPayload } from '../../modules/watch-bridge';
import type { AgentSession } from '../api/aipaClient';
import type { SavedProfile } from '../store/useProfileStore';

export function buildRoutineWatchSyncPayload(
  activeProfile: SavedProfile,
  targetSession: AgentSession | null,
  themeId: string,
): WatchSyncPayload {
  return {
    profileId: activeProfile.id,
    brokerUrl: activeProfile.brokerUrl,
    aipaToken: activeProfile.token,
    activeSessionId: targetSession?.id ?? '',
    activeSessionTitle: targetSession?.title ?? activeProfile.label,
    profile: activeProfile.profile,
    agentProvider: activeProfile.agentProvider,
    trackerProvider: activeProfile.trackerProvider,
    themeId,
  };
}

export function buildEmptyWatchSyncPayload(themeId: string): WatchSyncPayload {
  return {
    profileId: '',
    brokerUrl: '',
    aipaToken: '',
    activeSessionId: '',
    activeSessionTitle: 'AIPA',
    profile: 'enterprise_safe',
    agentProvider: 'copilot',
    trackerProvider: 'none',
    themeId,
  };
}
