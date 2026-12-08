import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import type { PendingInteraction, QuestionAnswerPayload } from '../../api/aipaClient';
import { confirmBiometricAction } from '../../services/deviceSecurity';
import { AppTheme } from '../../theme/themes';
import { useThemedStyles } from '../../theme/useAppTheme';
import { AgentQuestionCard } from './AgentQuestionCard';

interface Props {
  interaction: PendingInteraction;
  onRespond: (
    interaction: PendingInteraction,
    approved: boolean,
    denyReason?: string,
    responses?: QuestionAnswerPayload[],
  ) => Promise<void>;
}

export const AgentInteractionCard: React.FC<Props> = ({ interaction, onRespond }) => {
  const { styles: s, appTheme } = useThemedStyles(createInteractionStyles);
  const [busy, setBusy] = useState(false);

  if (interaction.kind === 'ask_question' && interaction.questions.length > 0) {
    const first = interaction.questions[0];
    return (
      <AgentQuestionCard
        questionData={{
          question: first.question,
          options: first.options,
          is_multi_select: first.is_multi_select,
          answered: false,
        }}
        onAnswer={async (answer, selectedOptions, writeIn) => {
          setBusy(true);
          try {
            await onRespond(interaction, true, answer, [
              {
                question: first.question,
                selected_options: selectedOptions,
                write_in: writeIn,
              },
            ]);
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  const requiresBiometric =
    interaction.risk_level === 'high' ||
    interaction.kind === 'deploy' ||
    interaction.kind === 'run_command' ||
    interaction.kind === 'permission';

  const handleAction = async (approved: boolean) => {
    if (busy) return;
    if (approved && requiresBiometric) {
      const ok = await confirmBiometricAction(
        interaction.risk_level === 'high'
          ? 'Autorizar comando de alto riesgo'
          : 'Autorizar ejecucion en tu workstation',
        interaction.command || interaction.title,
      );
      if (!ok) return;
    }
    setBusy(true);
    try {
      await onRespond(interaction, approved);
    } finally {
      setBusy(false);
    }
  };

  const stepLabel = interaction.id.includes(':') ? interaction.id.split(':').pop() : interaction.id;

  return (
    <View style={[s.card, interaction.risk_level === 'high' && s.cardHigh]}>
      <View style={s.header}>
        <View style={[s.badge, interaction.risk_level === 'high' && s.badgeHigh]}>
          <Text style={[s.badgeText, interaction.risk_level === 'high' && s.badgeTextHigh]}>
            {interaction.risk_level === 'high' ? 'RIESGO ALTO · ' : ''}
            {interaction.kind.replace(/_/g, ' ').toUpperCase()}
          </Text>
        </View>
        {stepLabel ? <Text style={s.stepText}>Paso {stepLabel}</Text> : null}
      </View>

      <Text style={s.desc}>{interaction.title || 'Aprobacion requerida'}</Text>

      {interaction.command ? (
        <View style={s.codeBox}>
          <Text selectable style={s.codeText}>
            {interaction.file_path ? `Archivo: ${interaction.file_path}` : interaction.command}
          </Text>
        </View>
      ) : interaction.file_path ? (
        <View style={s.codeBox}>
          <Text selectable style={s.codeText}>
            Archivo: {interaction.file_path}
          </Text>
        </View>
      ) : null}

      {interaction.preview && interaction.preview !== interaction.command ? (
        <View style={s.previewBox}>
          <Text style={s.previewLabel}>Vista previa del cambio propuesto</Text>
          <ScrollView nestedScrollEnabled style={s.previewScroll}>
            <Text selectable style={s.previewText}>
              {interaction.preview}
            </Text>
          </ScrollView>
        </View>
      ) : null}

      {busy ? (
        <View style={s.busyRow}>
          <ActivityIndicator size="small" color={appTheme.colors.accentPrimary} />
        </View>
      ) : (
        <View style={s.actions}>
          <TouchableOpacity
            style={s.denyBtn}
            onPress={() => void handleAction(false)}
            activeOpacity={0.75}
          >
            <Text style={s.denyText}>Rechazar</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={s.approveBtn}
            onPress={() => void handleAction(true)}
            activeOpacity={0.75}
          >
            <Text style={s.approveText}>
              {requiresBiometric ? 'Aprobar (Face ID)' : 'Aprobar'}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const createInteractionStyles = (t: AppTheme) => ({
  card: {
    marginVertical: 8,
    padding: 14,
    borderRadius: 16,
    backgroundColor: t.colors.bgCard,
    borderWidth: 1,
    borderColor: t.colors.accentWarmBorder,
  },
  cardHigh: {
    borderColor: t.colors.dangerBorder,
    backgroundColor: t.colors.dangerBg,
  },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: t.colors.accentWarmSoft,
    borderWidth: 1,
    borderColor: t.colors.accentWarmBorder,
  },
  badgeHigh: {
    backgroundColor: t.colors.dangerBg,
    borderColor: t.colors.dangerBorder,
  },
  badgeText: {
    color: t.colors.accentWarm,
    fontSize: 10.5,
    fontWeight: '700' as const,
  },
  badgeTextHigh: {
    color: t.colors.danger,
  },
  stepText: {
    color: t.colors.textMuted,
    fontSize: 11,
    fontWeight: '600' as const,
  },
  desc: {
    color: t.colors.textPrimary,
    fontSize: 13.5,
    lineHeight: 19,
    marginBottom: 8,
  },
  codeBox: {
    backgroundColor: t.colors.bgSheet,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    marginBottom: 8,
  },
  codeText: {
    color: t.colors.accentPrimary,
    fontSize: 12,
    fontFamily: 'Menlo',
  },
  previewBox: {
    backgroundColor: t.colors.bgSheet,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    marginBottom: 8,
    gap: 6,
  },
  previewLabel: {
    color: t.colors.textSecondary,
    fontSize: 11,
    fontWeight: '700' as const,
  },
  previewScroll: {
    maxHeight: 220,
  },
  previewText: {
    color: t.colors.textPrimary,
    fontSize: 11.5,
    lineHeight: 16,
    fontFamily: 'Menlo',
  },
  busyRow: {
    paddingVertical: 8,
    alignItems: 'center' as const,
  },
  actions: {
    flexDirection: 'row' as const,
    justifyContent: 'flex-end' as const,
    gap: 8,
    marginTop: 4,
  },
  denyBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: t.colors.dangerBg,
    borderWidth: 1,
    borderColor: t.colors.dangerBorder,
    justifyContent: 'center' as const,
  },
  denyText: {
    color: t.colors.danger,
    fontSize: 12.5,
    fontWeight: '700' as const,
  },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: t.colors.accentPrimary,
    justifyContent: 'center' as const,
  },
  approveText: {
    color: t.planet.badgeTextColor,
    fontSize: 12.5,
    fontWeight: '700' as const,
  },
});
