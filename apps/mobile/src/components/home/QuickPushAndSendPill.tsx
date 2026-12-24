import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AgentSession } from '../../api/aipaClient';
import { AppTheme } from '../../theme/themes';
import { useThemedStyles } from '../../theme/useAppTheme';
import { MicIcon, SendIcon } from '../icons';

interface Props {
  brokerOnline: boolean;
  sessions: AgentSession[];
  anchorSessionId: string | null;
  pinnedSessionIds: string[];
  selectedSessionId: string | null;
  isRecording: boolean;
  isTranscribing: boolean;
  onSelectSessionId: (id: string) => void;
  onToggleVoice: (targetSessionId: string) => Promise<void>;
  onCancelVoice?: () => void;
  onOpenChat: (session: AgentSession) => void;
}

export const QuickPushAndSendPill: React.FC<Props> = ({
  brokerOnline,
  sessions,
  anchorSessionId,
  pinnedSessionIds,
  selectedSessionId,
  isRecording,
  isTranscribing,
  onSelectSessionId,
  onToggleVoice,
  onCancelVoice,
  onOpenChat,
}) => {
  const { styles: s, appTheme } = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const bottomOffset = Math.max(insets.bottom, 10) + 60;
  const [feedback, setFeedback] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!isRecording) {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

  const ordered = useMemo(() => {
    const pinnedSet = new Set(pinnedSessionIds);
    const primary = sessions.filter((x) => !x.is_subagent || x.id === anchorSessionId || pinnedSet.has(x.id));
    const pool = primary.length > 0 ? primary : sessions;
    return [...pool].sort((a, b) => {
      if (a.id === anchorSessionId) return -1;
      if (b.id === anchorSessionId) return 1;
      const aPin = pinnedSet.has(a.id) ? 0 : 1;
      const bPin = pinnedSet.has(b.id) ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      const aActive = a.status === 'running' || a.status === 'waiting' ? 0 : 1;
      const bActive = b.status === 'running' || b.status === 'waiting' ? 0 : 1;
      return aActive - bActive;
    });
  }, [sessions, anchorSessionId, pinnedSessionIds]);

  const target =
    ordered.find((x) => x.id === selectedSessionId) ||
    (anchorSessionId ? ordered.find((x) => x.id === anchorSessionId) : null) ||
    ordered[0] ||
    null;
  if (!target) return null;

  const cycleTarget = () => {
    if (ordered.length < 2) return;
    const idx = ordered.findIndex((x) => x.id === target.id);
    const next = ordered[(idx + 1) % ordered.length];
    onSelectSessionId(next.id);
    setFeedback(`Destino: ${next.title}`);
  };

  const formattedElapsed = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, '0')}`;
  const label = isTranscribing
    ? 'Transcribiendo audio...'
    : isRecording
      ? `Grabando ${formattedElapsed} · Enviar`
      : `Voz rapida -> ${target.title}`;

  return (
    <View style={[s.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      {feedback ? (
        <View style={s.toast}>
          <Text style={s.toastText} numberOfLines={1}>
            {feedback}
          </Text>
        </View>
      ) : null}

      <View
        style={[
          s.pill,
          isRecording && {
            borderColor: appTheme.planet.listeningColor,
            backgroundColor: appTheme.colors.accentPrimarySoft,
          },
        ]}
      >
        <TouchableOpacity
          style={s.talkBtn}
          activeOpacity={0.78}
          disabled={!brokerOnline || isTranscribing}
          onPress={() => void onToggleVoice(target.id)}
          accessibilityRole="button"
          accessibilityLabel={label}
        >
          {isTranscribing ? (
            <ActivityIndicator size="small" color={appTheme.colors.accentWarm} />
          ) : isRecording ? (
            <SendIcon size={15} color={appTheme.planet.listeningColor} />
          ) : (
            <MicIcon size={15} color={appTheme.colors.accentPrimary} />
          )}
          <Text style={s.talkText} numberOfLines={1}>
            {label}
          </Text>
        </TouchableOpacity>

        {isRecording && onCancelVoice ? (
          <TouchableOpacity
            style={s.cycleBtn}
            onPress={onCancelVoice}
            accessibilityRole="button"
            accessibilityLabel="Cancelar grabacion de voz"
          >
            <Text style={[s.cycleText, { color: appTheme.colors.danger }]}>Cancelar</Text>
          </TouchableOpacity>
        ) : ordered.length > 1 ? (
          <TouchableOpacity
            style={s.cycleBtn}
            onPress={cycleTarget}
            accessibilityRole="button"
            accessibilityLabel="Cambiar sesion destino de voz"
          >
            <Text style={s.cycleText}>Cambiar</Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={s.openBtn}
          onPress={() => onOpenChat(target)}
          accessibilityRole="button"
          accessibilityLabel={`Abrir conversacion ${target.title}`}
        >
          <Text style={s.openText}>Ver</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const createStyles = (t: AppTheme) => ({
  wrap: {
    position: 'absolute' as const,
    left: 16,
    right: 16,
    alignItems: 'center' as const,
    gap: 6,
  },
  toast: {
    backgroundColor: t.colors.bgSheet,
    borderColor: t.colors.accentPrimaryBorder,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  toastText: {
    color: t.colors.textPrimary,
    fontSize: 11.5,
    fontWeight: '600' as const,
  },
  pill: {
    width: '100%' as const,
    maxWidth: 440,
    minHeight: 46,
    borderRadius: 23,
    backgroundColor: t.colors.bgPill,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: 8,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  talkBtn: {
    flex: 1,
    minHeight: 40,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: 8,
  },
  talkText: {
    flex: 1,
    color: t.colors.textPrimary,
    fontSize: 12.5,
    fontWeight: '600' as const,
  },
  cycleBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: t.colors.bgElevated,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  cycleText: {
    color: t.colors.textSecondary,
    fontSize: 11.5,
    fontWeight: '600' as const,
  },
  openBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: t.colors.accentPrimarySoft,
    borderWidth: 1,
    borderColor: t.colors.accentPrimaryBorder,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  openText: {
    color: t.colors.accentPrimary,
    fontSize: 11.5,
    fontWeight: '700' as const,
  },
});
