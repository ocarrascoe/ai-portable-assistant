import React, { useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  DEFAULT_QUICK_PROMPTS,
  type QuickPromptChip,
  type QuickPromptMode,
  removeQuickPrompt,
  toggleQuickPromptMode,
  upsertQuickPrompt,
} from '../../services/quickPromptsHelpers';
import { AppTheme } from '../../theme/themes';
import { useThemedStyles } from '../../theme/useAppTheme';
import { ModalCloseButton } from '../ui/ModalCloseButton';

interface Props {
  visible: boolean;
  chips: QuickPromptChip[];
  onSave: (next: QuickPromptChip[]) => void;
  onClose: () => void;
}

export const QuickPromptsEditorModal: React.FC<Props> = ({
  visible,
  chips,
  onSave,
  onClose,
}) => {
  const insets = useSafeAreaInsets();
  const { styles: s, appTheme } = useThemedStyles(createStyles);
  const [label, setLabel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<QuickPromptMode>('send');

  const handleAdd = () => {
    const next = upsertQuickPrompt(chips, { label, prompt, mode });
    if (next === chips) return;
    onSave(next);
    setLabel('');
    setPrompt('');
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        style={[
          s.safe,
          { paddingTop: Platform.OS === 'android' ? insets.top : 10, paddingBottom: insets.bottom },
        ]}
      >
        <View style={s.header}>
          <Text style={s.title}>Chips de instrucciones</Text>
          <ModalCloseButton onPress={onClose} label="Cerrar editor de chips" />
        </View>

        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <View style={s.formCard}>
            <Text style={s.sectionTitle}>Nuevo chip rapido</Text>
            <TextInput
              value={label}
              onChangeText={setLabel}
              placeholder="Etiqueta corta (ej. Corre build)"
              placeholderTextColor={appTheme.colors.textMuted}
              style={s.input}
            />
            <TextInput
              value={prompt}
              onChangeText={setPrompt}
              placeholder="Instruccion completa a insertar o enviar..."
              placeholderTextColor={appTheme.colors.textMuted}
              multiline
              style={[s.input, s.inputMulti]}
            />
            <View style={s.rowBetween}>
              <TouchableOpacity
                onPress={() => setMode((m) => (m === 'send' ? 'insert' : 'send'))}
                style={s.modeToggle}
                accessibilityRole="button"
              >
                <Text style={s.modeToggleText}>
                  Modo: {mode === 'send' ? 'Enviar en 1 toque' : 'Insertar en caja'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleAdd} style={s.addBtn} accessibilityRole="button">
                <Text style={s.addBtnText}>Anadir</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={s.rowBetween}>
            <Text style={s.sectionTitle}>Chips configurados ({chips.length})</Text>
            <TouchableOpacity onPress={() => onSave(DEFAULT_QUICK_PROMPTS)} style={s.resetBtn}>
              <Text style={s.resetText}>Restaurar base</Text>
            </TouchableOpacity>
          </View>

          {chips.map((chip) => (
            <View key={chip.id} style={s.itemCard}>
              <View style={s.rowBetween}>
                <Text style={s.itemLabel}>{chip.label}</Text>
                <View style={s.itemActions}>
                  <TouchableOpacity
                    onPress={() => onSave(toggleQuickPromptMode(chips, chip.id))}
                    style={s.miniBtn}
                  >
                    <Text style={s.miniBtnText}>
                      {chip.mode === 'send' ? 'Envia' : 'Inserta'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => onSave(removeQuickPrompt(chips, chip.id))}
                    style={[s.miniBtn, s.delBtn]}
                  >
                    <Text style={s.delText}>Quitar</Text>
                  </TouchableOpacity>
                </View>
              </View>
              <Text style={s.itemPrompt}>{chip.prompt}</Text>
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
};

const createStyles = (t: AppTheme) => ({
  safe: { flex: 1, backgroundColor: t.colors.bgModal },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.colors.borderSubtle,
    backgroundColor: t.colors.bgSheet,
  },
  title: { color: t.colors.textPrimary, fontSize: 16, fontWeight: '700' as const },
  body: { padding: 16, gap: 12, paddingBottom: 32 },
  formCard: {
    backgroundColor: t.colors.bgCard,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    gap: 10,
  },
  sectionTitle: { color: t.colors.textSecondary, fontSize: 12.5, fontWeight: '700' as const },
  input: {
    backgroundColor: t.colors.bgElevated,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: t.colors.textPrimary,
    fontSize: 13.5,
  },
  inputMulti: { minHeight: 72, textAlignVertical: 'top' as const },
  rowBetween: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 8,
  },
  modeToggle: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: t.colors.bgElevated,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
  },
  modeToggleText: { color: t.colors.textPrimary, fontSize: 12, fontWeight: '600' as const },
  addBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: t.colors.accentPrimary,
  },
  addBtnText: { color: t.planet.badgeTextColor, fontSize: 12.5, fontWeight: '700' as const },
  resetBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  resetText: { color: t.colors.accentPrimary, fontSize: 12, fontWeight: '600' as const },
  itemCard: {
    backgroundColor: t.colors.bgCard,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    gap: 6,
  },
  itemLabel: { color: t.colors.textPrimary, fontSize: 14, fontWeight: '700' as const },
  itemPrompt: { color: t.colors.textSecondary, fontSize: 12.5, lineHeight: 18 },
  itemActions: { flexDirection: 'row' as const, gap: 6 },
  miniBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: t.colors.accentPrimarySoft,
    borderWidth: 1,
    borderColor: t.colors.accentPrimaryBorder,
  },
  miniBtnText: { color: t.colors.accentPrimary, fontSize: 11, fontWeight: '600' as const },
  delBtn: { backgroundColor: t.colors.dangerBg, borderColor: t.colors.dangerBorder },
  delText: { color: t.colors.danger, fontSize: 11, fontWeight: '600' as const },
});
