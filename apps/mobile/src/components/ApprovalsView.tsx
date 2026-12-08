import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { AgentSession, PendingInteraction } from '../api/aipaClient';
import {
  confirmBiometricAction,
  interactionRequiresBiometric,
} from '../services/deviceSecurity';
import type { AppTheme } from '../theme/themes';

export interface SessionPendingApproval {
  session: AgentSession;
  interaction: PendingInteraction;
}

interface ApprovalsViewProps {
  theme: AppTheme;
  approvals: SessionPendingApproval[];
  busy: boolean;
  onRespond: (sessionId: string, interactionId: string, approved: boolean) => Promise<void>;
}

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  theme,
  approvals,
  busy,
  onRespond,
}) => {
  const handleApprove = async (sessionId: string, interaction: PendingInteraction) => {
    if (interactionRequiresBiometric(interaction)) {
      const ok = await confirmBiometricAction(
        interaction.risk_level === 'high'
          ? 'Autorizar accion de alto riesgo'
          : 'Autorizar ejecucion o edicion en tu workstation',
        interaction.file_path ? `Archivo: ${interaction.file_path}` : interaction.command || interaction.title,
      );
      if (!ok) return;
    }
    await onRespond(sessionId, interaction.id, true);
  };

  return (
  <View style={styles.container}>
    <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}>
      Aprobaciones Pendientes
    </Text>

    {approvals.length === 0 ? (
      <View
        style={[
          styles.card,
          { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
        ]}
      >
        <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
          No hay comandos ni interacciones pendientes de autorizacion.
        </Text>
      </View>
    ) : (
      approvals.map(({ session, interaction }) => (
        <View
          key={`${session.id}:${interaction.id}`}
          style={[
            styles.card,
            { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
          ]}
        >
          <View style={styles.rowBetween}>
            <Text style={[styles.sessionName, { color: theme.colors.textSecondary }]} numberOfLines={1}>
              {session.title}
            </Text>
            <Text style={[styles.riskBadge, { color: theme.colors.accentWarm }]}>
              Riesgo: {interaction.risk_level}
            </Text>
          </View>
          <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
            {interaction.title}
          </Text>
          {interaction.command || interaction.file_path ? (
            <Text
              selectable
              style={[
                styles.commandBox,
                {
                  backgroundColor: theme.colors.bgElevated,
                  color: theme.colors.textPrimary,
                },
              ]}
            >
              {interaction.file_path ? `Archivo: ${interaction.file_path}` : interaction.command}
            </Text>
          ) : null}

          {interaction.preview && interaction.preview !== interaction.command ? (
            <View
              style={[
                styles.previewBox,
                {
                  backgroundColor: theme.colors.bgElevated,
                  borderColor: theme.colors.borderSubtle,
                },
              ]}
            >
              <Text style={[styles.previewLabel, { color: theme.colors.textSecondary }]}>
                Vista previa del cambio propuesto
              </Text>
              <ScrollView nestedScrollEnabled style={styles.previewScroll}>
                <Text selectable style={[styles.previewText, { color: theme.colors.textPrimary }]}>
                  {interaction.preview}
                </Text>
              </ScrollView>
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            <Pressable
              onPress={() => void handleApprove(session.id, interaction)}
              disabled={busy}
              style={[
                styles.actionBtn,
                {
                  backgroundColor: theme.colors.activeChipBg,
                  borderColor: theme.colors.activeChipBorder,
                },
              ]}
            >
              <Text style={[styles.actionText, { color: theme.colors.activeChipText }]}>
                {interactionRequiresBiometric(interaction) ? 'Aprobar (Face ID)' : 'Aprobar'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void onRespond(session.id, interaction.id, false)}
              disabled={busy}
              style={[
                styles.actionBtn,
                {
                  backgroundColor: theme.colors.dangerBg,
                  borderColor: theme.colors.dangerBorder,
                },
              ]}
            >
              <Text style={[styles.actionText, { color: theme.colors.danger }]}>Rechazar</Text>
            </Pressable>
          </View>
        </View>
      ))
    )}
  </View>
  );
};

const styles = StyleSheet.create({
  container: { gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  card: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  sessionName: { fontSize: 12, fontWeight: '600', flex: 1, flexShrink: 1 },
  riskBadge: { fontSize: 12, fontWeight: '700' },
  title: { fontSize: 15, fontWeight: '700' },
  commandBox: {
    padding: 10,
    borderRadius: 8,
    fontFamily: 'Courier',
    fontSize: 12,
  },
  previewBox: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    gap: 6,
  },
  previewLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  previewScroll: {
    maxHeight: 220,
  },
  previewText: {
    fontFamily: 'Courier',
    fontSize: 11.5,
    lineHeight: 16,
  },
  mutedText: { fontSize: 13 },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { fontSize: 13, fontWeight: '700' },
});
