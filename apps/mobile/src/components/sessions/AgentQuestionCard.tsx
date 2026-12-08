import React, { useState } from 'react';
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { QuestionData } from '../../api/aipaClient';
import { AppTheme } from '../../theme/themes';
import { useThemedStyles } from '../../theme/useAppTheme';

interface Props {
  questionData: QuestionData;
  onAnswer: (answer: string, selectedOptions?: string[], writeIn?: string) => Promise<void> | void;
}

export const AgentQuestionCard: React.FC<Props> = ({ questionData, onAnswer }) => {
  const { styles, appTheme } = useThemedStyles(createQuestionStyles);
  const isAnswered = Boolean(questionData.answered);
  const [selected, setSelected] = useState<string[]>([]);
  const [customText, setCustomText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const toggleOption = (opt: string) => {
    if (isAnswered || submitting) return;
    if (questionData.is_multi_select) {
      setSelected((prev) => (prev.includes(opt) ? prev.filter((x) => x !== opt) : [...prev, opt]));
    } else {
      setSelected([opt]);
    }
  };

  const handleSubmit = async () => {
    if (isAnswered || submitting) return;
    const cleanCustom = customText.trim();
    const parts = [...selected];
    if (cleanCustom) parts.push(cleanCustom);
    if (parts.length === 0) return;

    setSubmitting(true);
    try {
      const answer = parts.length === 1 ? parts[0] : parts.join(', ');
      await onAnswer(answer, selected.length > 0 ? selected : undefined, cleanCustom || undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit = (selected.length > 0 || customText.trim().length > 0) && !submitting;

  return (
    <View style={[styles.card, isAnswered && styles.cardAnswered]}>
      <View style={styles.headerRow}>
        <View style={[styles.badge, isAnswered && styles.badgeAnswered]}>
          <Text style={[styles.badgeText, isAnswered && styles.badgeTextAnswered]}>
            {isAnswered ? 'Respondida' : 'Pregunta del Agente'}
          </Text>
        </View>
        {questionData.is_multi_select && !isAnswered ? (
          <Text style={{ color: appTheme.colors.textSecondary, fontSize: 11 }}>
            Seleccion multiple
          </Text>
        ) : null}
      </View>

      <Text style={styles.questionText}>{questionData.question}</Text>

      <View style={styles.optionsContainer}>
        {questionData.options.map((opt, idx) => {
          const isSelected = selected.includes(opt);
          const isChosenAnswer = isAnswered && Boolean(questionData.selected_answer?.includes(opt));

          return (
            <TouchableOpacity
              key={`${idx}-${opt.slice(0, 16)}`}
              activeOpacity={isAnswered ? 1 : 0.7}
              onPress={() => toggleOption(opt)}
              style={[
                styles.optionItem,
                isSelected && styles.optionItemSelected,
                isChosenAnswer && styles.optionItemAnswered,
              ]}
            >
              <View
                style={[
                  styles.indicatorCircle,
                  questionData.is_multi_select && styles.indicatorSquare,
                  (isSelected || isChosenAnswer) && styles.indicatorSelected,
                  isChosenAnswer && styles.indicatorAnswered,
                ]}
              >
                {isSelected || isChosenAnswer ? <View style={styles.indicatorDot} /> : null}
              </View>
              <Text
                style={[
                  styles.optionText,
                  (isSelected || isChosenAnswer) && styles.optionTextSelected,
                ]}
              >
                {opt}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {!isAnswered ? (
        <>
          <TextInput
            style={styles.customInput}
            placeholder="O escribe una respuesta personalizada..."
            placeholderTextColor={appTheme.colors.textMuted}
            value={customText}
            onChangeText={setCustomText}
            editable={!submitting}
          />

          <TouchableOpacity
            style={[styles.submitButton, !canSubmit && styles.submitButtonDisabled]}
            disabled={!canSubmit}
            onPress={() => void handleSubmit()}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={appTheme.planet.badgeTextColor} />
            ) : (
              <Text style={styles.submitButtonText}>Responder</Text>
            )}
          </TouchableOpacity>
        </>
      ) : null}
    </View>
  );
};

const createQuestionStyles = (t: AppTheme) => ({
  card: {
    backgroundColor: t.colors.bgCard,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.colors.accentPrimaryBorder,
    padding: 14,
    marginVertical: 8,
  },
  cardAnswered: {
    borderColor: t.colors.borderStrong,
    backgroundColor: t.colors.bgSheet,
  },
  headerRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: t.colors.accentPrimarySoft,
  },
  badgeAnswered: {
    backgroundColor: t.colors.bgElevated,
  },
  badgeText: {
    color: t.colors.accentPrimary,
    fontSize: 11,
    fontWeight: '700' as const,
    letterSpacing: 0.3,
  },
  badgeTextAnswered: {
    color: t.colors.textSecondary,
  },
  questionText: {
    color: t.colors.textPrimary,
    fontSize: 15,
    fontWeight: '600' as const,
    lineHeight: 22,
    marginBottom: 12,
  },
  optionsContainer: {
    gap: 8,
    marginBottom: 12,
  },
  optionItem: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    backgroundColor: t.colors.bgElevated,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    padding: 12,
    gap: 10,
  },
  optionItemSelected: {
    borderColor: t.colors.activeChipBorder,
    backgroundColor: t.colors.activeChipBg,
  },
  optionItemAnswered: {
    borderColor: t.colors.accentPrimaryBorder,
    backgroundColor: t.colors.accentPrimarySoft,
  },
  indicatorCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: t.colors.textMuted,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginTop: 2,
  },
  indicatorSquare: {
    borderRadius: 4,
  },
  indicatorSelected: {
    borderColor: t.colors.accentPrimary,
    backgroundColor: t.colors.accentPrimary,
  },
  indicatorAnswered: {
    borderColor: t.colors.accentPrimary,
    backgroundColor: t.colors.accentPrimary,
  },
  indicatorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: t.planet.badgeTextColor,
  },
  optionText: {
    flex: 1,
    color: t.colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  optionTextSelected: {
    color: t.colors.textPrimary,
    fontWeight: '600' as const,
  },
  customInput: {
    backgroundColor: t.colors.bgElevated,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    color: t.colors.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    marginBottom: 12,
  },
  submitButton: {
    backgroundColor: t.colors.accentPrimary,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    minHeight: 44,
  },
  submitButtonDisabled: {
    backgroundColor: t.colors.bgElevated,
    opacity: 0.6,
  },
  submitButtonText: {
    color: t.planet.badgeTextColor,
    fontSize: 13,
    fontWeight: '700' as const,
  },
});
