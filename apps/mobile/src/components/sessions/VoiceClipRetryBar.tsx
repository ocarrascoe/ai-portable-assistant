import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';
import type { VoiceClipHistoryItem } from '../../voice/voiceClipHistory';
import { CloseIcon } from '../icons';

interface Props {
  clips: VoiceClipHistoryItem[];
  isRetrying: boolean;
  onRetryClip: (clip: VoiceClipHistoryItem) => void;
  onDismissClip: (id: string) => void;
}

export const VoiceClipRetryBar: React.FC<Props> = ({
  clips,
  isRetrying,
  onRetryClip,
  onDismissClip,
}) => {
  const appTheme = useAppTheme();
  const [showHistory, setShowHistory] = useState(false);

  if (clips.length === 0) return null;
  const failedClips = clips.filter((c) => c.status === 'failed');
  const latestFailed = failedClips[0] || null;
  const recentSent = clips.filter((c) => c.status === 'sent').slice(0, 4);

  return (
    <View style={s.wrap}>
      {latestFailed ? (
        <View
          style={[
            s.failedBanner,
            {
              backgroundColor: appTheme.colors.dangerBg,
              borderColor: appTheme.colors.dangerBorder,
            },
          ]}
        >
          <View style={s.failedCopy}>
            <Text style={[s.failedTitle, { color: appTheme.colors.danger }]} numberOfLines={1}>
              {latestFailed.text ? 'Nota transcrita sin enviar' : 'Audio guardado sin enviar'}
            </Text>
            <Text style={[s.failedSub, { color: appTheme.colors.textSecondary }]} numberOfLines={1}>
              {latestFailed.text ||
                latestFailed.error ||
                'Error de red. Reintentar sin volver a grabar.'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => onRetryClip(latestFailed)}
            disabled={isRetrying}
            style={[s.retryBtn, { backgroundColor: appTheme.colors.accentPrimary }]}
            accessibilityRole="button"
            accessibilityLabel="Reintentar envio de nota de voz"
          >
            <Text style={[s.retryText, { color: appTheme.planet.badgeTextColor }]}>
              {isRetrying ? 'Enviando...' : 'Reintentar'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onDismissClip(latestFailed.id)}
            style={s.dismissBtn}
            accessibilityRole="button"
            accessibilityLabel="Descartar nota de voz fallida"
          >
            <CloseIcon size={14} color={appTheme.colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {recentSent.length > 0 ? (
        <View>
          <TouchableOpacity
            onPress={() => setShowHistory((v) => !v)}
            style={s.historyToggle}
            accessibilityRole="button"
          >
            <Text style={[s.historyToggleText, { color: appTheme.colors.textSecondary }]}>
              {showHistory ? 'Ocultar historial de voz' : `Historial voz (${recentSent.length})`}
            </Text>
          </TouchableOpacity>
          {showHistory ? (
            <View
              style={[
                s.historyList,
                {
                  backgroundColor: appTheme.colors.bgElevated,
                  borderColor: appTheme.colors.borderSubtle,
                },
              ]}
            >
              {recentSent.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => onRetryClip(item)}
                  disabled={isRetrying}
                  style={[s.historyRow, { borderBottomColor: appTheme.colors.borderSubtle }]}
                  accessibilityRole="button"
                >
                  <Text style={[s.historyText, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
                    {item.text || 'Nota de audio guardada'}
                  </Text>
                  <Text style={[s.historyAction, { color: appTheme.colors.accentPrimary }]}>
                    Reenviar
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
};

const s = StyleSheet.create({
  wrap: { gap: 6, marginBottom: 6 },
  failedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  failedCopy: { flex: 1 },
  failedTitle: { fontSize: 12, fontWeight: '700' },
  failedSub: { fontSize: 11 },
  retryBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9 },
  retryText: { fontSize: 11.5, fontWeight: '700' },
  dismissBtn: { padding: 6 },
  historyToggle: { alignSelf: 'flex-start', paddingVertical: 2 },
  historyToggleText: { fontSize: 11.5, fontWeight: '600' },
  historyList: { borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  historyText: { flex: 1, fontSize: 12 },
  historyAction: { fontSize: 11.5, fontWeight: '700' },
});
