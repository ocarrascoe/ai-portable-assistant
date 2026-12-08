import React from 'react';
import { Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useProfileStore } from '../../store/useProfileStore';
import { useAppTheme } from '../../theme/useAppTheme';
import {
  BellIcon,
  DevicePhoneIcon,
  LeafIcon,
  MoonIcon,
  PaletteIcon,
  SparklesIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  WindIcon,
} from '../icons';
import { topBarStyles as s } from './MainTopBarStyles';

interface Props {
  brokerOnline: boolean;
  assistantName?: string;
  profileLabel: string;
  pendingApprovalsCount: number;
  unreadNotificationsCount?: number;
  ttsEnabled?: boolean;
  onToggleTts?: () => void;
  onOpenProfiles: () => void;
  onOpenThemePicker: () => void;
  onOpenApprovals: () => void;
}

export const MainTopBar: React.FC<Props> = ({
  brokerOnline,
  assistantName = 'AIPA',
  profileLabel,
  pendingApprovalsCount,
  unreadNotificationsCount = 0,
  ttsEnabled = false,
  onToggleTts,
  onOpenProfiles,
  onOpenThemePicker,
  onOpenApprovals,
}) => {
  const appTheme = useAppTheme();
  const themePreference = useProfileStore((st) => st.themePreference);
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const ambientLabel =
    themePreference === 'auto' ? `Auto · ${appTheme.name}` : appTheme.name;
  const AmbientGlyph =
    appTheme.id === 'cosmos'
      ? SparklesIcon
      : appTheme.id === 'atardecer'
        ? MoonIcon
        : appTheme.id === 'bosque'
          ? LeafIcon
          : appTheme.id === 'invernadero'
            ? WindIcon
            : PaletteIcon;

  const totalBellBadge = pendingApprovalsCount + unreadNotificationsCount;

  return (
    <View style={[s.topBar, isLandscape && s.topBarLandscape]}>
      <View style={s.row}>
        <TouchableOpacity
          style={[
            s.roleBtn,
            { backgroundColor: appTheme.colors.bgPill, borderColor: appTheme.colors.borderSubtle },
            isLandscape && s.compactPill,
          ]}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={`Abrir perfiles y configuracion de ${assistantName}`}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          onPress={onOpenProfiles}
        >
          <View
            style={[
              s.dot,
              { backgroundColor: brokerOnline ? appTheme.colors.accentPrimary : appTheme.colors.danger },
            ]}
          />
          <DevicePhoneIcon size={14} color={appTheme.colors.accentPrimary} />
          <Text style={[s.roleText, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
            {assistantName} · {profileLabel}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            s.jarvisToggle,
            { backgroundColor: appTheme.colors.bgPill, borderColor: appTheme.colors.borderSubtle },
            isLandscape && s.compactPill,
          ]}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={`Tema visual: ${ambientLabel}`}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          onPress={onOpenThemePicker}
        >
          <AmbientGlyph size={14} color={appTheme.colors.accentWarm} />
          <Text style={[s.jarvisText, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
            {ambientLabel}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            s.bellBtn,
            {
              backgroundColor: appTheme.colors.bgPill,
              borderColor:
                totalBellBadge > 0
                  ? appTheme.colors.accentWarmBorder
                  : appTheme.colors.borderSubtle,
            },
            totalBellBadge > 0 && { backgroundColor: appTheme.colors.accentWarmSoft },
          ]}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={`Notificaciones y aprobaciones: ${totalBellBadge}`}
          onPress={onOpenApprovals}
        >
          <BellIcon
            size={16}
            color={totalBellBadge > 0 ? appTheme.colors.accentWarm : appTheme.colors.textSecondary}
          />
          {totalBellBadge > 0 ? (
            <View style={[s.bellBadge, { backgroundColor: appTheme.colors.accentWarm }]}>
              <Text style={[s.bellBadgeText, { color: appTheme.planet.badgeTextColor }]}>
                {totalBellBadge > 9 ? '9+' : totalBellBadge}
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>

        {onToggleTts ? (
          <TouchableOpacity
            style={[
              s.bellBtn,
              {
                backgroundColor: ttsEnabled
                  ? appTheme.colors.accentPrimarySoft
                  : appTheme.colors.bgPill,
                borderColor: ttsEnabled
                  ? appTheme.colors.accentPrimaryBorder
                  : appTheme.colors.borderSubtle,
              },
            ]}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={
              ttsEnabled ? 'Desactivar lectura automatica' : 'Activar lectura automatica'
            }
            onPress={onToggleTts}
          >
            {ttsEnabled ? (
              <SpeakerIcon size={16} color={appTheme.colors.accentPrimary} />
            ) : (
              <SpeakerOffIcon size={16} color={appTheme.colors.textSecondary} />
            )}
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
};
