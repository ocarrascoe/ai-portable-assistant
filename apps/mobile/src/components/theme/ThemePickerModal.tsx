import React from 'react';
import { Image, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useProfileStore } from '../../store/useProfileStore';
import { type BatterySaverMode } from '../../theme/batterySaverPolicy';
import { THEME_LIST, type ThemePreference } from '../../theme/themes';
import { THEME_WALLPAPERS } from '../../theme/themeWallpapers';
import { useAppTheme } from '../../theme/useAppTheme';
import { ModalCloseButton } from '../ui/ModalCloseButton';

interface Props {
  visible: boolean;
  onClose: () => void;
}

const BATTERY_MODES: Array<{ id: BatterySaverMode; label: string; hint: string }> = [
  { id: 'auto', label: 'Automatico', hint: 'Reduce particulas en reposo, fluido al trabajar' },
  { id: 'always', label: 'Ahorro', hint: 'Minimo consumo de animacion' },
  { id: 'off', label: 'Maximo', hint: 'Todas las particulas y halos activos' },
];

export const ThemePickerModal: React.FC<Props> = ({ visible, onClose }) => {
  const appTheme = useAppTheme();
  const themePreference = useProfileStore((st) => st.themePreference);
  const batterySaverMode = useProfileStore((st) => st.batterySaverMode);
  const setThemePreference = useProfileStore((st) => st.setThemePreference);
  const setBatterySaverMode = useProfileStore((st) => st.setBatterySaverMode);

  const selectPref = (pref: ThemePreference) => {
    setThemePreference(pref);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[s.container, { backgroundColor: appTheme.colors.bgModal }]}>
        <View style={[s.header, { borderBottomColor: appTheme.colors.borderSubtle }]}>
          <View style={s.headerCopy}>
            <Text style={[s.title, { color: appTheme.colors.textPrimary }]}>Entorno Visual</Text>
            <Text style={[s.subtitle, { color: appTheme.colors.textSecondary }]}>
              Elige tu atmosfera y ritmo de animacion
            </Text>
          </View>
          <ModalCloseButton onPress={onClose} label="Cerrar temas" />
        </View>

        <ScrollView contentContainerStyle={s.scroll}>
          <TouchableOpacity
            onPress={() => selectPref('auto')}
            activeOpacity={0.8}
            style={[
              s.autoCard,
              {
                backgroundColor: appTheme.colors.bgCard,
                borderColor:
                  themePreference === 'auto'
                    ? appTheme.colors.accentPrimary
                    : appTheme.colors.borderSubtle,
              },
            ]}
          >
            <View style={s.autoText}>
              <Text style={[s.cardTitle, { color: appTheme.colors.textPrimary }]}>
                Automatico segun hora
              </Text>
              <Text style={[s.cardSub, { color: appTheme.colors.textSecondary }]}>
                Pizarra de dia, Atardecer de tarde y Bosque de noche
              </Text>
            </View>
            {themePreference === 'auto' ? (
              <View style={[s.activePill, { backgroundColor: appTheme.colors.accentPrimary }]}>
                <Text style={[s.activePillText, { color: appTheme.planet.badgeTextColor }]}>
                  Activo
                </Text>
              </View>
            ) : null}
          </TouchableOpacity>

          <Text style={[s.sectionTitle, { color: appTheme.colors.textSecondary }]}>Temas fijos</Text>
          <View style={s.grid}>
            {THEME_LIST.map((item) => {
              const selected = themePreference === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => selectPref(item.id)}
                  activeOpacity={0.82}
                  style={[
                    s.themeCard,
                    {
                      backgroundColor: item.colors.bgCard,
                      borderColor: selected ? item.colors.accentPrimary : appTheme.colors.borderSubtle,
                    },
                  ]}
                >
                  <Image source={THEME_WALLPAPERS[item.id]} style={s.previewImg} resizeMode="cover" />
                  <View style={s.themeBody}>
                    <Text style={[s.cardTitle, { color: item.colors.textPrimary }]} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={[s.cardSub, { color: item.colors.textSecondary }]} numberOfLines={2}>
                      {item.subtitle}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[s.sectionTitle, { color: appTheme.colors.textSecondary }]}>
            Rendimiento y bateria
          </Text>
          <View style={s.batteryList}>
            {BATTERY_MODES.map((m) => {
              const selected = batterySaverMode === m.id;
              return (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setBatterySaverMode(m.id)}
                  style={[
                    s.batteryRow,
                    {
                      backgroundColor: appTheme.colors.bgCard,
                      borderColor: selected
                        ? appTheme.colors.accentPrimary
                        : appTheme.colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={s.autoText}>
                    <Text style={[s.cardTitle, { color: appTheme.colors.textPrimary }]}>
                      {m.label}
                    </Text>
                    <Text style={[s.cardSub, { color: appTheme.colors.textSecondary }]}>
                      {m.hint}
                    </Text>
                  </View>
                  {selected ? (
                    <View
                      style={[s.dotSelected, { backgroundColor: appTheme.colors.accentPrimary }]}
                    />
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
};

const s = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    gap: 12,
  },
  headerCopy: { flex: 1 },
  title: { fontSize: 19, fontWeight: '700' },
  subtitle: { fontSize: 12.5, marginTop: 2 },
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  sectionTitle: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  autoCard: {
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  autoText: { flex: 1, gap: 3 },
  cardTitle: { fontSize: 14.5, fontWeight: '700' },
  cardSub: { fontSize: 12, lineHeight: 16 },
  activePill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  activePillText: { fontSize: 11, fontWeight: '800' },
  grid: { gap: 10 },
  themeCard: {
    borderRadius: 16,
    borderWidth: 1.5,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 86,
  },
  previewImg: { width: 92, height: 86 },
  themeBody: { flex: 1, paddingHorizontal: 12, paddingVertical: 10, gap: 3 },
  batteryList: { gap: 8 },
  batteryRow: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 54,
  },
  dotSelected: { width: 10, height: 10, borderRadius: 5 },
});
