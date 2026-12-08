import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../../theme/useAppTheme';
import { ModalCloseButton } from '../ui/ModalCloseButton';

interface Props {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const SheetModalWrapper: React.FC<Props> = ({
  visible,
  title,
  subtitle,
  onClose,
  children,
}) => {
  const appTheme = useAppTheme();

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[s.safe, { backgroundColor: appTheme.colors.bgModal }]}>
        <View style={[s.header, { borderBottomColor: appTheme.colors.borderSubtle }]}>
          <View style={s.headerCopy}>
            <Text style={[s.title, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
              {title}
            </Text>
            {subtitle ? (
              <Text style={[s.subtitle, { color: appTheme.colors.textSecondary }]} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          <ModalCloseButton onPress={onClose} label={`Cerrar ${title}`} />
        </View>
        <ScrollView contentContainerStyle={s.scroll}>{children}</ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const s = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { fontSize: 18, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 2 },
  scroll: { padding: 16, gap: 12, paddingBottom: 40 },
});
