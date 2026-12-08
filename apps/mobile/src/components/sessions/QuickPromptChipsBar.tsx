import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import type { QuickPromptChip } from '../../services/quickPromptsHelpers';
import { AppTheme } from '../../theme/themes';
import { useThemedStyles } from '../../theme/useAppTheme';
import { SettingsIcon } from '../icons';

interface Props {
  chips: QuickPromptChip[];
  disabled?: boolean;
  onPressChip: (chip: QuickPromptChip) => void;
  onOpenEditor: () => void;
}

export const QuickPromptChipsBar: React.FC<Props> = ({
  chips,
  disabled = false,
  onPressChip,
  onOpenEditor,
}) => {
  const { styles: s, appTheme } = useThemedStyles(createStyles);
  if (chips.length === 0) return null;

  return (
    <View style={s.row}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.scroll}
        keyboardShouldPersistTaps="handled"
      >
        {chips.map((chip) => {
          const isDirect = chip.mode === 'send';
          return (
            <TouchableOpacity
              key={chip.id}
              onPress={() => onPressChip(chip)}
              disabled={disabled}
              activeOpacity={0.75}
              style={[s.chip, isDirect && s.chipDirect, disabled && s.disabled]}
              accessibilityRole="button"
              accessibilityLabel={`${chip.label}. ${isDirect ? 'Enviar al instante' : 'Insertar en texto'}`}
            >
              <Text style={[s.chipText, isDirect && s.chipTextDirect]} numberOfLines={1}>
                {chip.label}
              </Text>
            </TouchableOpacity>
          );
        })}

        <TouchableOpacity
          onPress={onOpenEditor}
          style={s.editBtn}
          accessibilityRole="button"
          accessibilityLabel="Configurar chips de instrucciones rapidas"
        >
          <SettingsIcon size={13} color={appTheme.colors.textSecondary} />
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

const createStyles = (t: AppTheme) => ({
  row: { paddingBottom: 6 },
  scroll: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, paddingRight: 8 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: t.colors.bgElevated,
    borderColor: t.colors.borderStrong,
  },
  chipDirect: {
    backgroundColor: t.colors.accentPrimarySoft,
    borderColor: t.colors.accentPrimaryBorder,
  },
  chipText: { fontSize: 11.5, fontWeight: '600' as const, color: t.colors.textSecondary },
  chipTextDirect: { color: t.colors.accentPrimary },
  disabled: { opacity: 0.45 },
  editBtn: {
    width: 30,
    height: 28,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    backgroundColor: t.colors.bgCard,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
});
