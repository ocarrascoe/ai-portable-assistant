import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { getThemedModelVisual } from '../../theme/modelColors';
import { AppTheme } from '../../theme/themes';
import { useThemedStyles } from '../../theme/useAppTheme';
import { renderModelGlyph, SELECTABLE_ANTIGRAVITY_MODELS } from '../AntigravityHeaderFace';

interface Props {
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
}

export const ModelSelectorBar: React.FC<Props> = ({ selectedModel, onSelectModel }) => {
  const { styles, appTheme } = useThemedStyles(createBarStyles);

  return (
    <View style={styles.container}>
      <Text style={styles.sectionLabel}>Modelo:</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {SELECTABLE_ANTIGRAVITY_MODELS.map((m) => {
          const isActive = m.id === selectedModel;
          const visual = getThemedModelVisual(m.id, appTheme);
          return (
            <TouchableOpacity
              key={m.id}
              style={[
                styles.modelPill,
                isActive && { borderColor: visual.borderColor, backgroundColor: visual.softBg },
              ]}
              onPress={() => onSelectModel(m.id)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={`Seleccionar modelo ${m.name}`}
            >
              {renderModelGlyph(
                m.id,
                12,
                isActive ? visual.color : appTheme.colors.textMuted,
              )}
              <Text
                style={[
                  styles.label,
                  isActive && { color: appTheme.colors.textPrimary, fontWeight: '700' },
                ]}
              >
                {m.shortLabel}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
};

const createBarStyles = (t: AppTheme) => ({
  container: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: 16,
    paddingVertical: 7,
    backgroundColor: t.colors.bgSheet,
    borderBottomWidth: 1,
    borderBottomColor: t.colors.borderSubtle,
    gap: 8,
  },
  sectionLabel: {
    color: t.colors.textMuted,
    fontSize: 11,
    fontWeight: '600' as const,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.5,
  },
  scrollContent: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingRight: 16,
  },
  modelPill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 5.5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 13,
    backgroundColor: t.colors.bgElevated,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
  },
  label: {
    color: t.colors.textSecondary,
    fontSize: 11.5,
    fontWeight: '500' as const,
  },
});
