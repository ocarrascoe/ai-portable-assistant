import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WatchBridge } from '../modules/watch-bridge';
import {
  createAipaClient,
  type AgentSession,
  type CapabilitiesResponse,
  type PendingInteraction,
  type QuestionAnswerPayload,
  type TrackerItem,
  type TranscriptMessage,
  type WorkspaceEntry,
} from './api/aipaClient';
import type { SessionPendingApproval } from './components/ApprovalsView';
import { ConsoleStatusView } from './components/ConsoleStatusView';
import { TrackersView } from './components/TrackersView';
import { AgentGalaxy } from './components/galaxy/AgentGalaxy';
import { deriveGalaxyFromSessions } from './components/galaxy/deriveGalaxyFromSessions';
import { BottomHudDock } from './components/home/BottomHudDock';
import { CompletionBanner } from './components/home/CompletionBanner';
import { MainTopBar } from './components/home/MainTopBar';
import { NetworkHealthModal } from './components/home/NetworkHealthModal';
import { QuickPushAndSendPill } from './components/home/QuickPushAndSendPill';
import { SheetModalWrapper } from './components/home/SheetModalWrapper';
import { markdownToSpeechText, summarizeForSpeech } from './components/markdownSpeech';
import { speakConcise, stopSpeech } from './services/ttsService';
import { NotificationCenterModal } from './components/notifications/NotificationCenterModal';
import { OnboardingWizardModal } from './components/onboarding/OnboardingWizardModal';
import { ConversationsModal } from './components/sessions/ConversationsModal';
import { filterAndOrderSessions } from './components/sessions/sessionOrdering';
import { TranscriptModal } from './components/sessions/TranscriptModal';
import { ThemeAmbientCanvas } from './components/theme/ThemeAmbientCanvas';
import { ThemePickerModal } from './components/theme/ThemePickerModal';
import { UnreadGloboStack, type UnreadConversationItem } from './components/UnreadGloboStack';
import { signPendingInteraction } from './services/approvalSigner';
import {
  confirmBiometricAction,
  interactionRequiresBiometric,
} from './services/deviceSecurity';
import {
  buildCustomizationPrompt,
  resolveActiveCustomModules,
} from './extensions/registry';
import { usePushNotifications } from './hooks/usePushNotifications';
import { loadTtsPreference, saveTtsPreference } from './services/deviceSecurity';
import {
  DEFAULT_QUICK_PROMPTS,
  type QuickPromptChip,
} from './services/quickPromptsHelpers';
import { loadQuickPrompts, saveQuickPrompts } from './services/quickPromptsStore';
import { profileStore, resolveAssistantName, useProfileStore } from './store/useProfileStore';
import { resolveTheme } from './theme/themes';
import { useVoiceCapture } from './voice/useVoiceCapture';
import {
  deleteVoiceClipHistory,
  loadVoiceClipHistory,
  recordVoiceClipHistory,
  type VoiceClipHistoryItem,
} from './voice/voiceClipHistory';
import { buildEmptyWatchSyncPayload, buildRoutineWatchSyncPayload } from './watch/watchSyncPayload';

type ActiveModal =
  | null
  | 'agents'
  | 'projects'
  | 'approvals'
  | 'extensions'
  | 'console'
  | 'networkHealth'
  | 'themePicker';

export function App(): React.ReactElement {
  const profileEpoch = useProfileStore((s) => s.profileEpoch);
  const activeProfileId = useProfileStore((s) => s.activeProfileId);
  const profiles = useProfileStore((s) => s.profiles);
  const themeId = useProfileStore((s) => s.themeId);
  const [wizardVisible, setWizardVisible] = useState(false);
  const [pendingPairUri, setPendingPairUri] = useState<string | null>(null);
  const [requestedSession, setRequestedSession] = useState<{ epoch: number; sessionId: string } | null>(null);
  const clearRequestedSession = useCallback(() => setRequestedSession(null), []);

  useEffect(() => {
    const handleUrl = (url: string | null | undefined) => {
      if (!url) return;
      if (url.startsWith('aipa://pair')) {
        setPendingPairUri(url);
        setWizardVisible(true);
        return;
      }
      if (!url.startsWith('aipa://session/')) return;
      try {
        const parsed = new URL(url);
        const state = profileStore.getState();
        const sessionId = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).trim();
        if (sessionId && state.activeProfileId && parsed.searchParams.get('profileId') === state.activeProfileId) {
          setRequestedSession({ epoch: state.profileEpoch, sessionId });
        } else {
          Alert.alert('Selecciona el chat', 'Este enlace no identifica el perfil activo. Abre la conversacion manualmente.');
        }
      } catch {
        Alert.alert('Enlace invalido', 'No se pudo abrir la conversacion.');
      }
    };
    void Linking.getInitialURL().then(handleUrl);
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, []);
  return (
    <SafeAreaProvider>
      <AipaMainScreen
        key={profileEpoch}
        profileEpoch={profileEpoch}
        setWizardVisible={setWizardVisible}
        setPendingPairUri={setPendingPairUri}
        requestedSession={requestedSession}
        clearRequestedSession={clearRequestedSession}
      />
      <OnboardingWizardModal
        visible={wizardVisible}
        theme={resolveTheme(themeId)}
        initialPairingUri={pendingPairUri}
        canDismiss={profiles.some((profile) => profile.id === activeProfileId)}
        onClose={() => setWizardVisible(false)}
        onPaired={() => setPendingPairUri(null)}
        onOpenSession={(session) => setRequestedSession({ epoch: profileStore.getState().profileEpoch, sessionId: session.id })}
      />
    </SafeAreaProvider>
  );
}

const AipaMainScreen: React.FC<{
  profileEpoch: number;
  setWizardVisible: (visible: boolean) => void;
  setPendingPairUri: (uri: string | null) => void;
  requestedSession: { epoch: number; sessionId: string } | null;
  clearRequestedSession: () => void;
}> = ({ profileEpoch, setWizardVisible, setPendingPairUri, requestedSession, clearRequestedSession }) => {
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const isTablet = Math.min(width, height) >= 700 || width >= 900;
  const faceSize = isTablet
    ? Math.min(height * 0.3, 188)
    : isLandscape
      ? Math.min(height * 0.36, 132)
      : Math.min(width * 0.58, 214);

  const profiles = useProfileStore((s) => s.profiles);
  const activeProfileId = useProfileStore((s) => s.activeProfileId);
  const themeId = useProfileStore((s) => s.themeId);
  const pinnedSessionIds = useProfileStore((s) => s.pinnedSessionIds);
  const hydrated = useProfileStore((s) => s.hydrated);
  const hydrate = useProfileStore((s) => s.hydrate);
  const setActiveProfile = useProfileStore((s) => s.setActiveProfile);
  const setProfileAnchorSession = useProfileStore((s) => s.setProfileAnchorSession);
  const setProfileAssistantName = useProfileStore((s) => s.setProfileAssistantName);
  const togglePinSession = useProfileStore((s) => s.togglePinSession);
  const removeProfile = useProfileStore((s) => s.removeProfile);
  const setThemeId = useProfileStore((s) => s.setThemeId);
  const appActive = useProfileStore((s) => s.isAppActive);
  const setAppActive = useProfileStore((s) => s.setAppActive);
  const setHasActiveAgents = useProfileStore((s) => s.setHasActiveAgents);

  const appTheme = resolveTheme(themeId);
  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? null,
    [profiles, activeProfileId],
  );
  const assistantName = resolveAssistantName(activeProfile);
  const anchorSessionId = activeProfile?.anchorSessionId ?? null;

  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptMessage[]>([]);
  const [transcriptTotalCount, setTranscriptTotalCount] = useState(0);
  const [transcriptHasMore, setTranscriptHasMore] = useState(false);
  const [transcriptLiveRunning, setTranscriptLiveRunning] = useState(false);
  const [transcriptCurrentAction, setTranscriptCurrentAction] = useState<string | null>(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [transcriptLoadingOlder, setTranscriptLoadingOlder] = useState(false);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [transcriptDraft, setTranscriptDraft] = useState('');
  const [reviewBeforeSend, setReviewBeforeSend] = useState(false);
  const [quickPrompts, setQuickPrompts] = useState<QuickPromptChip[]>(DEFAULT_QUICK_PROMPTS);
  const [voiceHistory, setVoiceHistory] = useState<VoiceClipHistoryItem[]>([]);
  const [sessionModels, setSessionModels] = useState<Record<string, string>>({});
  const [workspaces, setWorkspaces] = useState<WorkspaceEntry[]>([]);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [unreadCompletions, setUnreadCompletions] = useState<UnreadConversationItem[]>([]);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const ttsEnabledRef = useRef(false);
  ttsEnabledRef.current = ttsEnabled;
  const [trackerProvider, setTrackerProvider] = useState<string>('none');
  const [trackerItems, setTrackerItems] = useState<TrackerItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [watchStatusText, setWatchStatusText] = useState('Pendiente de sincronizar');
  const [completionBanner, setCompletionBanner] = useState<{
    visible: boolean;
    title: string;
    workspace: string;
    conversationId: string;
    summary?: string;
  } | null>(null);

  const selectedSessionIdRef = useRef<string | null>(selectedSessionId);
  selectedSessionIdRef.current = selectedSessionId;
  const previousStatusesRef = useRef<Map<string, string>>(new Map());
  const transcriptReqIdRef = useRef(0);
  const transcriptLoadedCountRef = useRef(20);
  const isCurrentProfile = useCallback(
    () => profileStore.getState().profileEpoch === profileEpoch,
    [profileEpoch],
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setAppActive(next === 'active');
    });
    return () => sub.remove();
  }, [setAppActive]);

  useEffect(() => {
    selectedSessionIdRef.current = null;
    previousStatusesRef.current.clear();
    setCapabilities(null);
    setSessions([]);
    setWorkspaces([]);
    setSelectedSessionId(null);
    setTranscript([]);
    setTranscriptDraft('');
    setSessionModels({});
    setUnreadCompletions([]);
    setUnreadNotificationsCount(0);
    setTrackerProvider('none');
    setTrackerItems([]);
    setErrorBanner(null);
  }, [activeProfile?.id]);

  useEffect(() => {
    if (!hydrated) void hydrate();
    void loadTtsPreference().then(setTtsEnabled);
    return () => stopSpeech();
  }, [hydrate, hydrated]);

  useEffect(() => {
    if (!activeProfile) return;
    void loadQuickPrompts(activeProfile.id)
      .then((prompts) => {
        if (isCurrentProfile()) setQuickPrompts(prompts);
      })
      .catch((err: unknown) => {
        if (isCurrentProfile()) setErrorBanner(err instanceof Error ? err.message : 'No se pudieron cargar los accesos rapidos.');
      });
    void loadVoiceClipHistory(activeProfile.id)
      .then((history) => {
        if (isCurrentProfile()) setVoiceHistory(history);
      })
      .catch((err: unknown) => {
        if (isCurrentProfile()) setErrorBanner(err instanceof Error ? err.message : 'No se pudo cargar el historial de voz.');
      });
  }, [activeProfile?.id, isCurrentProfile]);

  useEffect(() => {
    if (hydrated && !activeProfile) {
      setWizardVisible(true);
    }
  }, [hydrated, activeProfile]);

  useEffect(() => {
    if (!completionBanner?.visible) return;
    const t = setTimeout(() => setCompletionBanner(null), 8500);
    return () => clearTimeout(t);
  }, [completionBanner]);

  useEffect(() => {
    if (!statusNotice) return;
    const t = setTimeout(() => setStatusNotice(null), 4000);
    return () => clearTimeout(t);
  }, [statusNotice]);

  const client = useMemo(() => {
    if (!activeProfile) return null;
    return createAipaClient(activeProfile.brokerUrl, activeProfile.token);
  }, [activeProfile]);

  const voice = useVoiceCapture();

  const effectiveCapabilities = useMemo<CapabilitiesResponse>(() => {
    if (capabilities) return capabilities;
    const isSafe = (activeProfile?.profile ?? 'enterprise_safe') === 'enterprise_safe';
    const tracker = activeProfile?.trackerProvider ?? 'none';
    return {
      profile: activeProfile?.profile ?? 'enterprise_safe',
      agent_provider: activeProfile?.agentProvider ?? 'copilot',
      tracker_provider: tracker,
      agent_connected: false,
      features: {
        voice: true,
        trackers: isSafe ? tracker === 'jira' || tracker === 'local_markdown' : tracker !== 'none',
        enterprise_safe: isSafe,
      },
      extensions: [],
      agents: [],
    };
  }, [capabilities, activeProfile]);

  const activeCustomModules = useMemo(
    () => resolveActiveCustomModules(effectiveCapabilities),
    [effectiveCapabilities],
  );

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null,
    [sessions, selectedSessionId],
  );

  const selectedWorkspace = selectedSession?.workspace ?? '';

  const syncWatchContext = useCallback(
    (currentSessions: AgentSession[]) => {
      if (!isCurrentProfile()) return;
      if (!activeProfile) {
        if (hydrated) WatchBridge.syncContext(buildEmptyWatchSyncPayload(appTheme.id));
        return;
      }
      const target =
        currentSessions.find((s) => s.id === selectedSessionIdRef.current) ??
        currentSessions[0] ??
        null;

      const synced = WatchBridge.syncContext(
        buildRoutineWatchSyncPayload(activeProfile, target, appTheme.id),
      );

      const status = WatchBridge.getStatus();
      if (!status.supported) {
        setWatchStatusText('WatchConnectivity no disponible en este dispositivo');
      } else if (!status.paired) {
        setWatchStatusText('Apple Watch no emparejado');
      } else if (synced) {
        setWatchStatusText('Credenciales y perfil sincronizados con Apple Watch');
      } else {
        setWatchStatusText('Sincronizacion en cola para Apple Watch');
      }
    },
    [activeProfile, appTheme.id, hydrated, isCurrentProfile],
  );

  useEffect(() => {
    syncWatchContext([]);
  }, [profileEpoch, syncWatchContext]);

  const loadTranscriptFor = useCallback(
    async (sessionId: string, showSpinner = true) => {
      if (!client) return;
      const reqId = ++transcriptReqIdRef.current;
      if (showSpinner) setTranscriptLoading(true);
      setTranscriptError(null);
      try {
        const limit = Math.max(20, transcriptLoadedCountRef.current);
        const res = await client.getTranscript(sessionId, limit, 0);
        if (!isCurrentProfile() || transcriptReqIdRef.current !== reqId) return;
        setTranscript(res.messages);
        setTranscriptTotalCount(res.total_count);
        setTranscriptHasMore(res.has_more);
        setTranscriptLiveRunning(res.is_running);
        setTranscriptCurrentAction(res.current_action ?? null);
      } catch (err) {
        if (!isCurrentProfile() || transcriptReqIdRef.current !== reqId) return;
        setTranscriptError(
          err instanceof Error ? err.message : 'No se pudo cargar el historial de la sesion.',
        );
      } finally {
        if (transcriptReqIdRef.current === reqId) {
          setTranscriptLoading(false);
        }
      }
    },
    [client, isCurrentProfile],
  );

  const loadOlderTranscriptFor = useCallback(
    async (sessionId: string) => {
      if (!client || transcriptLoadingOlder) return;
      setTranscriptLoadingOlder(true);
      try {
        const res = await client.getTranscript(sessionId, 20, transcript.length);
        if (!isCurrentProfile()) return;
        setTranscript((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const older = res.messages.filter((m) => !existingIds.has(m.id));
          const merged = [...older, ...prev];
          transcriptLoadedCountRef.current = merged.length;
          return merged;
        });
        setTranscriptTotalCount(res.total_count);
        setTranscriptHasMore(res.has_more);
      } catch (err) {
        if (!isCurrentProfile()) return;
        setTranscriptError(
          err instanceof Error ? err.message : 'Error al cargar mensajes anteriores.',
        );
      } finally {
        setTranscriptLoadingOlder(false);
      }
    },
    [client, transcript.length, transcriptLoadingOlder, isCurrentProfile],
  );

  const refreshBrokerData = useCallback(async () => {
    if (!client) return;
    setRefreshing(true);
    try {
      const [caps, fetchedSessions, notifResp, wsResp] = await Promise.all([
        client.getCapabilities(),
        client.listSessions(),
        client.getNotificationHistory(30).catch(() => null),
        client.listWorkspaces().catch(() => null),
      ]);
      if (!isCurrentProfile()) return;

      if (notifResp) setUnreadNotificationsCount(notifResp.unread_count);
      if (wsResp) setWorkspaces(wsResp);

      for (const session of fetchedSessions) {
        const prev = previousStatusesRef.current.get(session.id);
        if (prev === 'running' && session.status === 'idle') {
          let summary = 'Tarea finalizada';
          try {
            const tr = await client.getTranscript(session.id, 4, 0);
            const lastBot = [...tr.messages]
              .reverse()
              .find((m) => m.role !== 'user' && m.content.trim().length > 0);
            if (lastBot) {
              summary = markdownToSpeechText(lastBot.content, 180) || summary;
            }
          } catch {
            // Keep concise fallback summary if transcript lookup fails.
          }
          if (!isCurrentProfile()) return;

          const wsShort = session.workspace.split('/').pop() || 'workspace';
          const isCurrentlyViewing =
            transcriptOpen && selectedSessionIdRef.current === session.id;

          if (!isCurrentlyViewing) {
            setCompletionBanner({
              visible: true,
              title: session.title,
              workspace: wsShort,
              conversationId: session.id,
              summary,
            });
            setUnreadCompletions((curr) => [
              {
                id: session.id,
                title: session.title,
                workspace: wsShort,
                summary,
                stepCount: session.step_count,
                completedAt: Date.now(),
              },
              ...curr.filter((u) => u.id !== session.id),
            ].slice(0, 6));
          }

          if (ttsEnabledRef.current) {
            const speech = summarizeForSpeech(`${session.title}. ${summary}`, 220);
            if (speech) {
              void speakConcise(speech);
            }
          }
        }
        previousStatusesRef.current.set(session.id, session.status);
      }

      setCapabilities(caps);
      setSessions(fetchedSessions);
      setErrorBanner(null);

      const resolvedSessionId =
        fetchedSessions.find((s) => s.id === selectedSessionIdRef.current)?.id ??
        (anchorSessionId ? fetchedSessions.find((s) => s.id === anchorSessionId)?.id : undefined) ??
        fetchedSessions.find((s) => pinnedSessionIds.includes(s.id))?.id ??
        fetchedSessions.find((s) => !s.is_subagent)?.id ??
        fetchedSessions[0]?.id ??
        null;
      selectedSessionIdRef.current = resolvedSessionId;
      setSelectedSessionId(resolvedSessionId);

      if (resolvedSessionId && transcriptOpen) {
        await loadTranscriptFor(resolvedSessionId, false);
      }
      if (!isCurrentProfile()) return;

      if (caps.features.trackers) {
        const trackerResp = await client.listTrackerItems();
        if (!isCurrentProfile()) return;
        setTrackerProvider(trackerResp.provider);
        setTrackerItems(trackerResp.items);
      } else {
        setTrackerProvider(caps.tracker_provider);
        setTrackerItems([]);
      }

      syncWatchContext(fetchedSessions);
    } catch (err) {
      if (!isCurrentProfile()) return;
      setErrorBanner(err instanceof Error ? err.message : 'Error al consultar el broker.');
    } finally {
      setRefreshing(false);
    }
  }, [client, loadTranscriptFor, syncWatchContext, transcriptOpen, anchorSessionId, pinnedSessionIds, isCurrentProfile]);

  useEffect(() => {
    if (!client || !appActive) return;
    void refreshBrokerData();
    const unsubscribe = client.subscribeStateStream(
      () => {
        void refreshBrokerData();
      },
      () => {
        // Auto-reconnect handles transient SSE disconnects; polling safety net covers the gap.
      },
    );
    return unsubscribe;
  }, [client, appActive, refreshBrokerData]);

  const hasLiveWork = useMemo(
    () =>
      sessions.some(
        (s) => s.status === 'running' || s.status === 'waiting' || s.pending_interactions.length > 0,
      ),
    [sessions],
  );

  useEffect(() => {
    if (!client || !appActive) return;
    const intervalMs = transcriptOpen || hasLiveWork ? 3000 : 15000;
    const timer = setInterval(() => {
      void refreshBrokerData();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [client, appActive, transcriptOpen, hasLiveWork, refreshBrokerData]);

  useEffect(() => {
    if (!client || !selectedSessionId || !transcriptOpen) return;
    void loadTranscriptFor(selectedSessionId);
  }, [client, selectedSessionId, transcriptOpen, loadTranscriptFor]);

  const pendingApprovals = useMemo<SessionPendingApproval[]>(() => {
    const list: SessionPendingApproval[] = [];
    for (const session of sessions) {
      for (const interaction of session.pending_interactions) {
        list.push({ session, interaction });
      }
    }
    return list;
  }, [sessions]);

  const galaxy = useMemo(
    () =>
      deriveGalaxyFromSessions({
        sessions,
        approvals: pendingApprovals,
        anchorSessionId,
        assistantName,
        isVoiceRecording: voice.isRecording,
        isTranscribing: voice.isTranscribing,
        isConnected: Boolean(activeProfile && !errorBanner),
        statusMessage: statusNotice ?? errorBanner ?? undefined,
      }),
    [
      sessions,
      pendingApprovals,
      anchorSessionId,
      assistantName,
      voice.isRecording,
      voice.isTranscribing,
      activeProfile,
      errorBanner,
      statusNotice,
    ],
  );

  const orderedPrimarySessions = useMemo(
    () =>
      filterAndOrderSessions(sessions, {
        scope: 'primary',
        filter: 'all',
        pinnedIds: pinnedSessionIds,
        anchorSessionId,
      }),
    [sessions, pinnedSessionIds, anchorSessionId],
  );

  useEffect(() => {
    setHasActiveAgents(galaxy.isAgentWorking);
  }, [galaxy.isAgentWorking, setHasActiveAgents]);

  const withBusyAction = async (task: () => Promise<void>) => {
    if (!isCurrentProfile()) return;
    setBusy(true);
    try {
      await task();
      if (!isCurrentProfile()) return;
      await refreshBrokerData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Operacion fallida.');
    } finally {
      setBusy(false);
    }
  };

  const openSessionTranscript = (session: AgentSession) => {
    selectedSessionIdRef.current = session.id;
    setSelectedSessionId(session.id);
    transcriptLoadedCountRef.current = 20;
    setTranscript([]);
    setTranscriptTotalCount(0);
    setTranscriptHasMore(false);
    setTranscriptLiveRunning(false);
    setTranscriptCurrentAction(null);
    setTranscriptError(null);
    setUnreadCompletions((curr) => curr.filter((u) => u.id !== session.id));
    void client?.markNotificationsRead({ conversation_id: session.id }).catch(() => {});
    setActiveModal(null);
    setTranscriptOpen(true);
    void loadTranscriptFor(session.id, true);
  };

  useEffect(() => {
    if (!requestedSession) return;
    if (requestedSession.epoch === profileEpoch && isCurrentProfile()) {
      selectedSessionIdRef.current = requestedSession.sessionId;
      setSelectedSessionId(requestedSession.sessionId);
      setActiveModal(null);
      setTranscriptOpen(true);
    }
    clearRequestedSession();
  }, [requestedSession, profileEpoch, isCurrentProfile, clearRequestedSession]);

  const openConversationById = useCallback(
    (conversationId: string) => {
      const matched = sessions.find((s) => s.id === conversationId);
      if (matched) {
        openSessionTranscript(matched);
        return;
      }
      setUnreadCompletions((curr) => curr.filter((u) => u.id !== conversationId));
      selectedSessionIdRef.current = conversationId;
      setSelectedSessionId(conversationId);
      setActiveModal(null);
      setTranscriptOpen(true);
      void loadTranscriptFor(conversationId, true);
    },
    [sessions, client, loadTranscriptFor],
  );

  usePushNotifications(
    client,
    activeProfile?.label || 'AIPA Mobile',
    openConversationById,
    activeProfile?.id ?? null,
    isCurrentProfile,
  );

  const handleToggleTts = () => {
    const next = !ttsEnabled;
    setTtsEnabled(next);
    if (!next) stopSpeech();
    void saveTtsPreference(next);
    setStatusNotice(next ? 'Lectura automatica activada' : 'Lectura automatica desactivada');
  };

  const handleToggleQuickVoice = async (targetSessionId: string) => {
    if (!client) return;
    if (voice.isRecording) {
      const transcribed = await voice.stopAndTranscribe(client, 'es');
      if (transcribed && isCurrentProfile()) {
        await withBusyAction(async () => {
          await client.sendMessage(targetSessionId, transcribed);
          setStatusNotice('Comando de voz enviado');
        });
      }
      return;
    }
    await voice.startRecording();
  };

  const handlePlanetVoiceStart = () => {
    if (!activeProfile) {
      setWizardVisible(true);
      return;
    }
    if (!voice.isRecording && !voice.isTranscribing) {
      void voice.startRecording();
    }
  };

  const handlePlanetVoiceStop = () => {
    if (!voice.isRecording) return;
    const targetSession = galaxy.anchorSession ?? selectedSession;
    const targetId = targetSession?.id;
    if (!targetId || !client) {
      void voice.cancelRecording();
      setActiveModal('agents');
      return;
    }
    void (async () => {
      const transcribed = await voice.stopAndTranscribe(client, 'es');
      if (transcribed && isCurrentProfile()) {
        await withBusyAction(async () => {
          await client.sendMessage(targetId, transcribed);
          setStatusNotice(`Enviado a ${targetSession.title}`);
        });
      }
    })();
  };

  const profileLabel = effectiveCapabilities.features.enterprise_safe
    ? 'Empresa'
    : 'Personal';

  const stageContent = (
    <View style={styles.stageWrap}>
      <View style={[styles.center, { paddingBottom: isLandscape ? 116 : 148 }]}>
        <AgentGalaxy
          satellites={galaxy.orbitalSatellites}
          jarvisState={galaxy.effectiveFaceState}
          jarvisStatusMessage={galaxy.effectiveStatusMessage}
          jarvisSize={
            galaxy.orbitalSatellites.length > 0
              ? Math.min(faceSize * 0.78, isLandscape ? 114 : 172)
              : faceSize
          }
          personalOnline={Boolean(activeProfile && !errorBanner)}
          onPressInJarvis={handlePlanetVoiceStart}
          onPressOutJarvis={handlePlanetVoiceStop}
          onCancelJarvis={() => void voice.cancelRecording()}
          onSelectSatellite={(sat) => {
            const matched = sessions.find((x) => x.id === sat.id);
            if (matched) openSessionTranscript(matched);
          }}
        />
      </View>

      <UnreadGloboStack
        items={unreadCompletions}
        onOpen={(item) => openConversationById(item.id)}
        onDismiss={(id) => {
          setUnreadCompletions((curr) => curr.filter((u) => u.id !== id));
          void client?.markNotificationsRead({ conversation_id: id }).catch(() => {});
        }}
      />

      <QuickPushAndSendPill
        brokerOnline={Boolean(activeProfile && !errorBanner)}
        sessions={sessions}
        anchorSessionId={anchorSessionId}
        pinnedSessionIds={pinnedSessionIds}
        selectedSessionId={selectedSessionId}
        isRecording={voice.isRecording}
        isTranscribing={voice.isTranscribing}
        onSelectSessionId={setSelectedSessionId}
        onToggleVoice={handleToggleQuickVoice}
        onCancelVoice={() => void voice.cancelRecording()}
        onOpenChat={openSessionTranscript}
      />

      <BottomHudDock
        sessionsCount={orderedPrimarySessions.length}
        extensionsCount={activeCustomModules.length}
        onOpenAgents={() => setActiveModal('agents')}
        onOpenProjects={() => setActiveModal('projects')}
        onOpenExtensions={() => setActiveModal('extensions')}
        onOpenConsole={() => setActiveModal('console')}
      />
    </View>
  );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: appTheme.colors.bgCanvas }]}>
      <StatusBar style={appTheme.isDark ? 'light' : 'dark'} />
      <ThemeAmbientCanvas />

      <CompletionBanner
        banner={completionBanner}
        onPress={() => {
          if (!completionBanner) return;
          const matched = sessions.find((s) => s.id === completionBanner.conversationId);
          setCompletionBanner(null);
          if (matched) openSessionTranscript(matched);
          else setActiveModal('agents');
        }}
      />

      <MainTopBar
        brokerOnline={Boolean(activeProfile && !errorBanner)}
        assistantName={assistantName}
        profileLabel={activeProfile ? profileLabel : 'Sin vincular'}
        pendingApprovalsCount={pendingApprovals.length}
        unreadNotificationsCount={unreadNotificationsCount}
        ttsEnabled={ttsEnabled}
        onToggleTts={handleToggleTts}
        onOpenProfiles={() => setActiveModal('console')}
        onOpenThemePicker={() => setActiveModal('themePicker')}
        onOpenApprovals={() => setActiveModal('approvals')}
      />

      {errorBanner ? (
        <View
          style={[
            styles.errorBanner,
            {
              backgroundColor: appTheme.colors.dangerBg,
              borderColor: appTheme.colors.dangerBorder,
            },
          ]}
        >
          <Text style={[styles.errorBannerText, { color: appTheme.colors.danger }]} numberOfLines={2}>
            {errorBanner}
          </Text>
        </View>
      ) : null}

      {isTablet ? (
        <View style={styles.tabletSplit}>
          <View
            style={[
              styles.tabletSidebar,
              {
                backgroundColor: appTheme.colors.bgSheet,
                borderRightColor: appTheme.colors.borderSubtle,
              },
            ]}
          >
            <Text style={[styles.sidebarHeading, { color: appTheme.colors.textSecondary }]}>
              Sesiones Principales
            </Text>
            {orderedPrimarySessions.slice(0, 6).map((item) => {
              const active = item.id === selectedSession?.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => openSessionTranscript(item)}
                  style={[
                    styles.sidebarItem,
                    {
                      backgroundColor: active
                        ? appTheme.colors.accentPrimarySoft
                        : appTheme.colors.bgCard,
                      borderColor: active
                        ? appTheme.colors.accentPrimaryBorder
                        : appTheme.colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[styles.sidebarItemTitle, { color: appTheme.colors.textPrimary }]}
                    numberOfLines={1}
                  >
                    {item.title}
                  </Text>
                  <Text
                    style={[styles.sidebarItemMeta, { color: appTheme.colors.textSecondary }]}
                    numberOfLines={1}
                  >
                    {item.status.toUpperCase()} · {item.workspace.split('/').pop()}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.flexOne}>{stageContent}</View>
        </View>
      ) : (
        stageContent
      )}

      <ConversationsModal
        visible={activeModal === 'agents'}
        client={client}
        sessions={sessions}
        workspaces={workspaces}
        sessionModels={sessionModels}
        anchorSessionId={anchorSessionId}
        pinnedSessionIds={pinnedSessionIds}
        refreshing={refreshing}
        busy={busy}
        onClose={() => setActiveModal(null)}
        onRefresh={() => void refreshBrokerData()}
        onSelectSession={openSessionTranscript}
        onOpenSessionById={openConversationById}
        onSelectModel={(sessionId, modelId) => {
          setSessionModels((prev) => ({ ...prev, [sessionId]: modelId }));
          void client?.setSessionModel(sessionId, modelId).catch(() => {});
        }}
        onTogglePin={togglePinSession}
        onSetAnchor={(sessionId) => {
          if (activeProfile) setProfileAnchorSession(activeProfile.id, sessionId);
        }}
        onCreateSession={async (workspace, prompt, agent) => {
          await withBusyAction(async () => {
            const created = await client?.createSession({
              workspace,
              initial_prompt: prompt || undefined,
              ...(agent ? { agent } : {}),
            });
            if (created && isCurrentProfile()) openSessionTranscript(created);
          });
        }}
        agents={effectiveCapabilities.agents}
      />

      <TranscriptModal
        visible={transcriptOpen}
        session={selectedSession}
        client={client}
        messages={transcript}
        totalCount={transcriptTotalCount}
        hasMore={transcriptHasMore}
        isLiveRunning={transcriptLiveRunning}
        currentAction={transcriptCurrentAction}
        loading={transcriptLoading}
        loadingOlder={transcriptLoadingOlder}
        errorText={transcriptError}
        busy={busy}
        isRecording={voice.isRecording}
        isTranscribing={voice.isTranscribing}
        selectedModel={
          (selectedSession &&
            (sessionModels[selectedSession.id] || selectedSession.model)) ||
          'hydrogen'
        }
        draft={transcriptDraft}
        onChangeDraft={setTranscriptDraft}
        reviewBeforeSend={reviewBeforeSend}
        onToggleReviewBeforeSend={() => setReviewBeforeSend((v) => !v)}
        quickPrompts={quickPrompts}
        onSaveQuickPrompts={(next) => {
          if (!activeProfile || !isCurrentProfile()) return;
          setQuickPrompts(next);
          void saveQuickPrompts(activeProfile.id, next).catch((err: unknown) => {
            if (isCurrentProfile()) setErrorBanner(err instanceof Error ? err.message : 'No se pudieron guardar los accesos rapidos.');
          });
        }}
        voiceHistory={voiceHistory.filter(
          (clip) => !selectedSession || clip.conversationId === selectedSession.id,
        )}
        onRetryVoiceClip={async (clip) => {
          if (!selectedSession || !client || !activeProfile) return;
          const activeModel = sessionModels[selectedSession.id] || selectedSession.model || undefined;
          await withBusyAction(async () => {
            const textToSend =
              clip.text.trim() || (clip.audioUri ? await client.transcribeAudio(clip.audioUri, 'es') : '');
            if (!textToSend || !isCurrentProfile()) return;
            await client.sendMessage(selectedSession.id, textToSend, activeModel);
            const nextHist = await recordVoiceClipHistory(activeProfile.id, {
              ...clip,
              text: textToSend,
              status: 'sent',
              error: undefined,
            });
            setVoiceHistory(nextHist);
            await loadTranscriptFor(selectedSession.id, false);
          });
        }}
        onDismissVoiceClip={async (id) => {
          if (!activeProfile) return;
          const next = await deleteVoiceClipHistory(activeProfile.id, id);
          if (isCurrentProfile()) setVoiceHistory(next);
        }}
        onSelectModel={(modelId) => {
          if (!selectedSession) return;
          setSessionModels((prev) => ({ ...prev, [selectedSession.id]: modelId }));
          void client?.setSessionModel(selectedSession.id, modelId).catch(() => {});
        }}
        onClose={() => setTranscriptOpen(false)}
        onRefresh={() => {
          if (selectedSession) void loadTranscriptFor(selectedSession.id, false);
        }}
        onLoadOlder={async () => {
          if (selectedSession) await loadOlderTranscriptFor(selectedSession.id);
        }}
        onStopSession={async () => {
          if (!selectedSession) return;
          await withBusyAction(async () => {
            await client?.stopSession(selectedSession.id);
          });
        }}
        onSendMessage={async (text) => {
          if (!selectedSession) return;
          const activeModel = sessionModels[selectedSession.id] || selectedSession.model || undefined;
          await withBusyAction(async () => {
            await client?.sendMessage(selectedSession.id, text, activeModel);
            await loadTranscriptFor(selectedSession.id, false);
          });
        }}
        onRespondInteraction={async (
          interaction: PendingInteraction,
          approved: boolean,
          denyReason?: string,
          responses?: QuestionAnswerPayload[],
        ) => {
          if (!selectedSession) return;
          await withBusyAction(async () => {
            const approvalProof = approved
              ? await signPendingInteraction(selectedSession.id, interaction, activeProfile?.id)
              : null;
            if (!isCurrentProfile()) return;
            await client?.respondInteraction(selectedSession.id, {
              interaction_id: interaction.id,
              approved,
              deny_reason: denyReason,
              responses,
              ...(approvalProof ? { approval_proof: approvalProof } : {}),
            });
            await loadTranscriptFor(selectedSession.id, false);
          });
        }}
        onStartVoice={async () => {
          await voice.startRecording();
        }}
        onStopVoice={async (reviewMode, attachmentNotes = [], onSent) => {
          if (!selectedSession || !client || !activeProfile) return;
          const transcribed = await voice.stopAndTranscribe(client, 'es');
          if (!isCurrentProfile()) return;
          if (!transcribed && attachmentNotes.length === 0) return;
          if (reviewMode) {
            if (transcribed) {
              setTranscriptDraft((prev) => (prev.trim() ? `${prev.trim()} ${transcribed}` : transcribed));
            }
            return;
          }
          const combinedText = [
            ...attachmentNotes,
            ...(transcribed ? [transcribed] : []),
          ].join('\n');
          const clipId = `voice-${Date.now()}`;
          const activeModel = sessionModels[selectedSession.id] || selectedSession.model || undefined;
          try {
            await withBusyAction(async () => {
              await client.sendMessage(selectedSession.id, combinedText, activeModel);
              onSent?.();
              const nextHist = await recordVoiceClipHistory(activeProfile.id, {
                id: clipId,
                conversationId: selectedSession.id,
                text: combinedText,
                status: 'sent',
                createdAt: new Date().toISOString(),
              });
              setVoiceHistory(nextHist);
              await loadTranscriptFor(selectedSession.id, false);
            });
          } catch (err) {
            const nextHist = await recordVoiceClipHistory(activeProfile.id, {
              id: clipId,
              conversationId: selectedSession.id,
              text: combinedText,
              status: 'failed',
              error: err instanceof Error ? err.message : 'Error de envio',
              createdAt: new Date().toISOString(),
            });
            setVoiceHistory(nextHist);
          }
        }}
        onCancelVoice={voice.cancelRecording}
      />

      <ThemePickerModal
        visible={activeModal === 'themePicker'}
        onClose={() => setActiveModal(null)}
      />

      <NotificationCenterModal
        visible={activeModal === 'approvals'}
        client={client}
        localUnread={unreadCompletions}
        pendingApprovals={pendingApprovals}
        busy={busy}
        onRespondApproval={(sid, iid, approved) =>
          withBusyAction(async () => {
            const matched = pendingApprovals.find(
              (item) => item.session.id === sid && item.interaction.id === iid,
            );
            if (approved) {
              const targetInteraction = matched?.interaction;
              if (!targetInteraction || interactionRequiresBiometric(targetInteraction)) {
                const ok = await confirmBiometricAction(
                  `Aprobar accion remota: ${targetInteraction?.title ?? iid}`,
                );
                if (!ok || !isCurrentProfile()) return;
              }
            }
            const approvalProof =
              approved && matched
                ? await signPendingInteraction(sid, matched.interaction, activeProfile?.id)
                : null;
            if (!isCurrentProfile()) return;
            await client?.respondInteraction(sid, {
              interaction_id: iid,
              approved,
              ...(approvalProof ? { approval_proof: approvalProof } : {}),
            });
          })
        }
        onOpenConversation={openConversationById}
        onMarkSeenLocal={(cid) => {
          setUnreadCompletions((curr) => curr.filter((u) => u.id !== cid));
        }}
        onClose={() => {
          setActiveModal(null);
          void client?.getNotificationHistory(30).then((r) => setUnreadNotificationsCount(r.unread_count)).catch(() => {});
        }}
      />

      <NetworkHealthModal
        visible={activeModal === 'networkHealth'}
        client={client}
        deviceName={activeProfile?.label || 'AIPA Mobile'}
        onClose={() => setActiveModal(null)}
      />

      <SheetModalWrapper
        visible={activeModal === 'projects'}
        title="Proyectos y Roadmaps"
        subtitle={effectiveCapabilities.features.trackers ? trackerProvider : 'Tracker desactivado'}
        onClose={() => setActiveModal(null)}
      >
        {effectiveCapabilities.features.trackers ? (
          <TrackersView
            theme={appTheme}
            provider={trackerProvider}
            items={trackerItems}
            busy={busy}
            onRefresh={() => void refreshBrokerData()}
            onDispatchItem={(itemId) =>
              withBusyAction(async () => {
                await client?.dispatchTrackerItem(itemId, {
                  session_id: selectedSessionId ?? undefined,
                });
              })
            }
            onMarkDone={(itemId) =>
              withBusyAction(async () => {
                await client?.transitionTrackerItem(itemId, 'Done');
              })
            }
            onRunTaskAction={async (item, action) => {
              const targetSessionId = selectedSessionId ?? anchorSessionId;
              if (!client || !targetSessionId) {
                setStatusNotice('Selecciona primero una conversacion para enviar la accion.');
                return;
              }
              await withBusyAction(async () => {
                await client.dispatchTrackerItem(item.id, {
                  session_id: targetSessionId,
                  action,
                });
                setActiveModal(null);
                setSelectedSessionId(targetSessionId);
                setTranscriptOpen(true);
              });
            }}
          />
        ) : (
          <View
            style={[
              styles.infoCard,
              { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderSubtle },
            ]}
          >
            <Text style={[styles.infoTitle, { color: appTheme.colors.textPrimary }]}>
              Sin tracker configurado
            </Text>
            <Text style={[styles.infoBody, { color: appTheme.colors.textSecondary }]}>
              Configura tracker = "local_markdown", "jira" o "notion" en tu broker Rust para gestionar hitos aqui.
            </Text>
          </View>
        )}
      </SheetModalWrapper>

      <SheetModalWrapper
        visible={activeModal === 'extensions'}
        title="Modulos y Personalizacion"
        subtitle="Extensiones activas de tu asistente"
        onClose={() => setActiveModal(null)}
      >
        {activeCustomModules.length > 0 && client && activeProfile ? (
          activeCustomModules.map((mod) => (
            <View
              key={mod.id}
              style={[
                styles.infoCard,
                { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderSubtle },
              ]}
            >
              <Text style={[styles.infoTitle, { color: appTheme.colors.textPrimary }]}>
                {mod.title}
              </Text>
              {mod.subtitle ? (
                <Text style={[styles.infoBody, { color: appTheme.colors.textSecondary }]}>
                  {mod.subtitle}
                </Text>
              ) : null}
              {mod.render({
                theme: appTheme,
                client,
                capabilities: effectiveCapabilities,
                activeProfile,
              })}
            </View>
          ))
        ) : (
          <View
            style={[
              styles.infoCard,
              { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderSubtle },
            ]}
          >
            <Text style={[styles.infoTitle, { color: appTheme.colors.textPrimary }]}>
              Ninguna extension instalada todavia
            </Text>
            <Text style={[styles.infoBody, { color: appTheme.colors.textSecondary }]}>
              Abre Consola y pulsa "Personalizar mi asistente" para pedirle al agente que construya modulos nuevos en Rust y movil.
            </Text>
          </View>
        )}
      </SheetModalWrapper>

      <SheetModalWrapper
        visible={activeModal === 'console'}
        title="Consola y Perfiles"
        subtitle={activeProfile ? activeProfile.brokerUrl : 'Sin broker vinculado'}
        onClose={() => setActiveModal(null)}
      >
        <ConsoleStatusView
          theme={appTheme}
          profiles={profiles}
          activeProfile={activeProfile}
          capabilities={capabilities}
          watchStatusText={watchStatusText}
          busy={busy}
          defaultWorkspace={selectedWorkspace}
          onSelectProfile={setActiveProfile}
          onRemoveProfile={removeProfile}
          onRenameAssistant={setProfileAssistantName}
          onOpenWizard={() => {
            setActiveModal(null);
            setPendingPairUri(null);
            setWizardVisible(true);
          }}
          onSelectTheme={setThemeId}
          onSyncWatch={() => syncWatchContext(sessions)}
          onOpenNetworkHealth={() => setActiveModal('networkHealth')}
          onStartCustomization={(workspace, goal, repoWorkflow, visibility) =>
            withBusyAction(async () => {
              if (!client) return;
              const created = await client.createSession({
                workspace,
                title: `Personalizar ${assistantName}`,
                initial_prompt: buildCustomizationPrompt({
                  assistantName,
                  profile: effectiveCapabilities.profile,
                  agentProvider: effectiveCapabilities.agent_provider,
                  trackerProvider: effectiveCapabilities.tracker_provider,
                  goal,
                  repoWorkflow,
                  visibility,
                }),
              });
              if (isCurrentProfile()) openSessionTranscript(created);
            })
          }
        />
      </SheetModalWrapper>

    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  flexOne: { flex: 1 },
  stageWrap: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorBanner: {
    marginHorizontal: 16,
    marginBottom: 4,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorBannerText: { fontSize: 12, fontWeight: '600' },
  tabletSplit: { flex: 1, flexDirection: 'row' },
  tabletSidebar: { width: 300, borderRightWidth: 1, padding: 12, gap: 8 },
  sidebarHeading: {
    fontSize: 11.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  sidebarItem: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 3 },
  sidebarItemTitle: { fontSize: 13.5, fontWeight: '700' },
  sidebarItemMeta: { fontSize: 11.5 },
  infoCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 6 },
  infoTitle: { fontSize: 15, fontWeight: '700' },
  infoBody: { fontSize: 13, lineHeight: 19 },
});

export default App;
