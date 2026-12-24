import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type {
  AgentSession,
  AipaBrokerClient,
  PendingInteraction,
  QuestionAnswerPayload,
  TranscriptMessage,
} from '../../api/aipaClient';
import type { QuickPromptChip } from '../../services/quickPromptsHelpers';
import { useAppTheme } from '../../theme/useAppTheme';
import type { VoiceClipHistoryItem } from '../../voice/voiceClipHistory';
import { AntigravityHeaderFace } from '../AntigravityHeaderFace';
import { BookOpenIcon, ChevronDownIcon, RefreshIcon, StopSquareIcon } from '../icons';
import { ModalCloseButton } from '../ui/ModalCloseButton';
import { AgentArtifactsModal } from './AgentArtifactsModal';
import { AgentInteractionCard } from './AgentInteractionCard';
import { AgentLiveFeedback } from './AgentLiveFeedback';
import { AgentMessageBubble } from './AgentMessageBubble';
import { ModelSelectorBar } from './ModelSelectorBar';
import { QuickPromptsEditorModal } from './QuickPromptsEditorModal';
import { TranscriptFooter } from './TranscriptFooter';

interface Props {
  visible: boolean;
  session: AgentSession | null;
  client: AipaBrokerClient | null;
  messages: TranscriptMessage[];
  totalCount: number;
  hasMore: boolean;
  isLiveRunning: boolean;
  currentAction: string | null;
  loading: boolean;
  loadingOlder: boolean;
  errorText: string | null;
  busy: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  selectedModel: string;
  draft: string;
  onChangeDraft: (text: string) => void;
  reviewBeforeSend: boolean;
  onToggleReviewBeforeSend: () => void;
  quickPrompts: QuickPromptChip[];
  onSaveQuickPrompts: (next: QuickPromptChip[]) => void;
  voiceHistory: VoiceClipHistoryItem[];
  onRetryVoiceClip: (clip: VoiceClipHistoryItem) => Promise<void>;
  onDismissVoiceClip: (id: string) => Promise<void>;
  onSelectModel: (modelId: string) => void;
  onClose: () => void;
  onRefresh: () => void;
  onLoadOlder: () => Promise<void>;
  onStopSession: () => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
  onRespondInteraction: (
    interaction: PendingInteraction,
    approved: boolean,
    denyReason?: string,
    responses?: QuestionAnswerPayload[],
  ) => Promise<void>;
  onStartVoice: () => Promise<void>;
  onStopVoice: (
    reviewMode: boolean,
    attachmentNotes?: string[],
    onSent?: () => void,
  ) => Promise<void>;
  onCancelVoice: () => Promise<void>;
}

export const TranscriptModal: React.FC<Props> = ({
  visible,
  session,
  client,
  messages,
  totalCount,
  hasMore,
  isLiveRunning,
  currentAction,
  loading,
  loadingOlder,
  errorText,
  busy,
  isRecording,
  isTranscribing,
  selectedModel,
  draft,
  onChangeDraft,
  reviewBeforeSend,
  onToggleReviewBeforeSend,
  quickPrompts,
  onSaveQuickPrompts,
  voiceHistory,
  onRetryVoiceClip,
  onDismissVoiceClip,
  onSelectModel,
  onClose,
  onRefresh,
  onLoadOlder,
  onStopSession,
  onSendMessage,
  onRespondInteraction,
  onStartVoice,
  onStopVoice,
  onCancelVoice,
}) => {
  const appTheme = useAppTheme();
  const insets = useSafeAreaInsets();
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const lastScrolledSessionRef = useRef<string | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [chipsEditorOpen, setChipsEditorOpen] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  useEffect(() => {
    if (!visible) {
      setModelPickerOpen(false);
      setArtifactsOpen(false);
      setChipsEditorOpen(false);
      setShowScrollBottom(false);
      lastScrolledSessionRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const eventName = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const sub = Keyboard.addListener(eventName, () => {
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 80);
    });
    return () => sub.remove();
  }, [visible]);

  useEffect(() => {
    if (!visible || !session?.id || loading || messages.length === 0) return;
    if (lastScrolledSessionRef.current !== session.id) {
      lastScrolledSessionRef.current = session.id;
      const timer = setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: false });
      }, 90);
      return () => clearTimeout(timer);
    }
  }, [visible, session?.id, loading, messages.length]);

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement: lm, contentOffset: co, contentSize: cs } = e.nativeEvent;
    const distanceFromBottom = cs.height - lm.height - co.y;
    setShowScrollBottom(distanceFromBottom > 140);
  };

  if (!session) return null;

  const isRunning = session.status === 'running' || isLiveRunning;
  const isAntigravity = session.provider === 'antigravity';
  const workspaceShort = session.workspace.split('/').filter(Boolean).pop() || session.workspace;
  const stepSummary = totalCount > 0 ? `${totalCount} msgs` : `${session.step_count} pasos`;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          s.safe,
          {
            backgroundColor: appTheme.colors.bgModal,
            paddingTop: Math.max(insets.top, Platform.OS === 'ios' ? 44 : 0),
            paddingBottom: insets.bottom,
          },
        ]}
      >
        <KeyboardAvoidingView
          style={s.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View
            style={[
              s.header,
              {
                backgroundColor: appTheme.colors.bgSheet,
                borderBottomColor: appTheme.colors.borderSubtle,
              },
            ]}
          >
            <View style={s.headerLeft}>
              {isAntigravity ? (
                <AntigravityHeaderFace
                  selectedModel={selectedModel}
                  isRunning={isRunning}
                  onPressModel={() => setModelPickerOpen((v) => !v)}
                />
              ) : (
                <View
                  style={[
                    s.providerPill,
                    {
                      backgroundColor: appTheme.colors.accentPrimarySoft,
                      borderColor: appTheme.colors.accentPrimaryBorder,
                    },
                  ]}
                >
                  <Text style={[s.providerPillText, { color: appTheme.colors.accentPrimary }]}>
                    {session.provider.toUpperCase()}
                  </Text>
                </View>
              )}

              <View style={s.headerCopy}>
                <Text style={[s.title, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
                  {session.title}
                </Text>
                <Text style={[s.subtitle, { color: appTheme.colors.textSecondary }]} numberOfLines={1}>
                  {workspaceShort} · {stepSummary}
                </Text>
              </View>
            </View>

            <View style={s.headerActions}>
              <TouchableOpacity
                onPress={() => setArtifactsOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Ver planes y reportes de la sesion"
                style={[
                  s.iconBtn,
                  {
                    backgroundColor: appTheme.colors.bgCard,
                    borderColor: appTheme.colors.borderSubtle,
                  },
                ]}
              >
                <BookOpenIcon size={16} color={appTheme.colors.textSecondary} />
              </TouchableOpacity>

              <Pressable
                onPress={onRefresh}
                accessibilityRole="button"
                accessibilityLabel="Actualizar conversacion"
                style={[
                  s.iconBtn,
                  {
                    backgroundColor: appTheme.colors.bgCard,
                    borderColor: appTheme.colors.borderSubtle,
                  },
                ]}
              >
                <RefreshIcon size={16} color={appTheme.colors.textSecondary} />
              </Pressable>

              {isRunning ? (
                <Pressable
                  onPress={() => void onStopSession()}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Detener ejecucion"
                  style={[
                    s.stopBtn,
                    {
                      backgroundColor: appTheme.colors.dangerBg,
                      borderColor: appTheme.colors.dangerBorder,
                    },
                  ]}
                >
                  <StopSquareIcon size={14} color={appTheme.colors.danger} />
                  <Text style={[s.stopText, { color: appTheme.colors.danger }]}>Detener</Text>
                </Pressable>
              ) : null}

              <ModalCloseButton onPress={onClose} label="Cerrar chat" />
            </View>
          </View>

          {isAntigravity && modelPickerOpen ? (
            <ModelSelectorBar
              selectedModel={selectedModel}
              onSelectModel={(nextModel) => {
                onSelectModel(nextModel);
                setModelPickerOpen(false);
              }}
            />
          ) : null}

          {errorText ? (
            <View
              style={[
                s.errorBanner,
                {
                  backgroundColor: appTheme.colors.dangerBg,
                  borderColor: appTheme.colors.dangerBorder,
                },
              ]}
            >
              <Text style={[s.errorBannerText, { color: appTheme.colors.danger }]}>
                {errorText}
              </Text>
              <TouchableOpacity onPress={onRefresh} style={s.retryInline}>
                <Text style={[s.retryInlineText, { color: appTheme.colors.accentPrimary }]}>
                  Reintentar
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={s.scrollWrap}>
            <ScrollView
              ref={scrollViewRef}
              contentContainerStyle={s.scroll}
              keyboardShouldPersistTaps="handled"
              onScroll={handleScroll}
              scrollEventThrottle={16}
            >
            {hasMore ? (
              <TouchableOpacity
                onPress={() => void onLoadOlder()}
                disabled={loadingOlder}
                style={[
                  s.loadOlderBtn,
                  {
                    backgroundColor: appTheme.colors.bgCard,
                    borderColor: appTheme.colors.borderStrong,
                  },
                ]}
                accessibilityRole="button"
              >
                {loadingOlder ? (
                  <ActivityIndicator size="small" color={appTheme.colors.accentPrimary} />
                ) : (
                  <Text style={[s.loadOlderText, { color: appTheme.colors.accentPrimary }]}>
                    Cargar mensajes anteriores
                  </Text>
                )}
              </TouchableOpacity>
            ) : null}

            {session.pending_interactions.map((interaction) => (
              <AgentInteractionCard
                key={interaction.id}
                interaction={interaction}
                onRespond={onRespondInteraction}
              />
            ))}

            {loading && messages.length === 0 ? (
              <View style={s.loaderWrap}>
                <ActivityIndicator color={appTheme.colors.accentPrimary} />
                <Text style={[s.loaderText, { color: appTheme.colors.textSecondary }]}>
                  Cargando historial...
                </Text>
              </View>
            ) : messages.length === 0 ? (
              <Text style={[s.emptyText, { color: appTheme.colors.textSecondary }]}>
                Sin mensajes todavia. Envia una instruccion o dicta por voz.
              </Text>
            ) : (
              messages.map((msg) => (
                <AgentMessageBubble
                  key={msg.id}
                  message={msg}
                  client={client}
                  onSendAnswer={onSendMessage}
                />
              ))
            )}

              <AgentLiveFeedback isRunning={isRunning} currentAction={currentAction} />
            </ScrollView>

            {showScrollBottom ? (
              <TouchableOpacity
                onPress={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel="Ir al final de la conversacion"
                style={[
                  s.scrollBottomBtn,
                  {
                    backgroundColor: appTheme.colors.accentPrimary,
                    shadowColor: '#000',
                  },
                ]}
              >
                <ChevronDownIcon size={20} color={appTheme.planet.badgeTextColor} />
              </TouchableOpacity>
            ) : null}
          </View>

          <TranscriptFooter
            sessionId={session.id}
            client={client}
            draft={draft}
            onChangeDraft={onChangeDraft}
            busy={busy}
            isRecording={isRecording}
            isTranscribing={isTranscribing}
            reviewBeforeSend={reviewBeforeSend}
            onToggleReviewBeforeSend={onToggleReviewBeforeSend}
            quickPrompts={quickPrompts}
            voiceHistory={voiceHistory}
            onOpenChipsEditor={() => setChipsEditorOpen(true)}
            onSendMessage={onSendMessage}
            onStartVoice={onStartVoice}
            onStopVoice={onStopVoice}
            onCancelVoice={onCancelVoice}
            onRetryVoiceClip={onRetryVoiceClip}
            onDismissVoiceClip={onDismissVoiceClip}
          />
        </KeyboardAvoidingView>

        <AgentArtifactsModal
          visible={artifactsOpen}
          sessionId={session.id}
          client={client}
          onClose={() => setArtifactsOpen(false)}
        />

        <QuickPromptsEditorModal
          visible={chipsEditorOpen}
          chips={quickPrompts}
          onSave={onSaveQuickPrompts}
          onClose={() => setChipsEditorOpen(false)}
        />
      </View>
    </Modal>
  );
};

const s = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { fontSize: 15.5, fontWeight: '700' },
  subtitle: { fontSize: 11, marginTop: 1 },
  providerPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  providerPillText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 18,
    borderWidth: 1,
  },
  stopText: { fontSize: 11.5, fontWeight: '700' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  errorBannerText: { flex: 1, fontSize: 12, fontWeight: '600' },
  retryInline: { paddingVertical: 4, paddingHorizontal: 8 },
  retryInlineText: { fontSize: 12, fontWeight: '700' },
  loadOlderBtn: {
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 4,
  },
  loadOlderText: { fontSize: 12, fontWeight: '700' },
  scrollWrap: { flex: 1, position: 'relative' },
  scroll: { padding: 14, gap: 10, paddingBottom: 24 },
  scrollBottomBtn: {
    position: 'absolute',
    right: 16,
    bottom: 14,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 6,
  },
  loaderWrap: { paddingVertical: 24, alignItems: 'center', gap: 8 },
  loaderText: { fontSize: 12.5 },
  emptyText: { textAlign: 'center', paddingVertical: 28, fontSize: 13 },
});
