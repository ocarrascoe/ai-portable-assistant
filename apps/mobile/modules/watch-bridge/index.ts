import { requireOptionalNativeModule } from 'expo-modules-core';

export interface WatchBridgeStatus {
  supported: boolean;
  paired: boolean;
  watchAppInstalled: boolean;
  reachable: boolean;
}

export interface WatchSyncPayload {
  profileId: string;
  brokerUrl: string;
  aipaToken: string;
  activeSessionId: string;
  activeSessionTitle: string;
  profile: 'enterprise_safe' | 'personal';
  agentProvider: string;
  trackerProvider: string;
  safeReadOnlyMode?: boolean | null;
  themeId?: string;
}

interface WatchBridgeNativeModule {
  isSupported(): boolean;
  getStatus(): WatchBridgeStatus;
  syncContext(
    profileId: string,
    brokerUrl: string,
    aipaToken: string,
    activeSessionId: string,
    activeSessionTitle: string,
    profile: string,
    agentProvider: string,
    trackerProvider: string,
    safeReadOnlyMode: boolean | null,
    themeId: string,
  ): boolean;
}

const NativeWatchBridge = requireOptionalNativeModule<WatchBridgeNativeModule>('WatchBridge');

export const WatchBridge = {
  isSupported: (): boolean => {
    try {
      return NativeWatchBridge?.isSupported() ?? false;
    } catch {
      return false;
    }
  },

  getStatus: (): WatchBridgeStatus => {
    try {
      return (
        NativeWatchBridge?.getStatus() ?? {
          supported: false,
          paired: false,
          watchAppInstalled: false,
          reachable: false,
        }
      );
    } catch {
      return {
        supported: false,
        paired: false,
        watchAppInstalled: false,
        reachable: false,
      };
    }
  },

  syncContext: (payload: WatchSyncPayload): boolean => {
    try {
      return (
        NativeWatchBridge?.syncContext(
          payload.profileId,
          payload.brokerUrl,
          payload.aipaToken,
          payload.activeSessionId,
          payload.activeSessionTitle,
          payload.profile,
          payload.agentProvider,
          payload.trackerProvider,
          payload.safeReadOnlyMode ?? null,
          payload.themeId ?? 'bosque',
        ) ?? false
      );
    } catch {
      return false;
    }
  },
};
