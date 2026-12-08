import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AgentSession, PendingInteraction } from '../api/aipaClient';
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
}) => (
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
          {interaction.command ? (
            <Text
              style={[
                styles.commandBox,
                {
                  backgroundColor: theme.colors.bgElevated,
                  color: theme.colors.textPrimary,
                },
              ]}
            >
              {interaction.command}
            </Text>
          ) : null}

          <View style={styles.actionsRow}>
            <Pressable
              onPress={() => void onRespond(session.id, interaction.id, true)}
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
                Aprobar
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
