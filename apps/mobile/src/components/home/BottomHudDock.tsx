import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../theme/useAppTheme';
import { AntigravityIcon, ClipboardIcon, SparklesIcon, TerminalIcon } from '../icons';

interface Props {
  sessionsCount: number;
  extensionsCount: number;
  onOpenAgents: () => void;
  onOpenProjects: () => void;
  onOpenExtensions: () => void;
  onOpenConsole: () => void;
}

export const BottomHudDock: React.FC<Props> = ({
  sessionsCount,
  extensionsCount,
  onOpenAgents,
  onOpenProjects,
  onOpenExtensions,
  onOpenConsole,
}) => {
  const appTheme = useAppTheme();
  const insets = useSafeAreaInsets();
  const bottomOffset = Math.max(insets.bottom, 10) + 6;
  const sideOffset = Math.max(insets.left, insets.right, 12);
  const pillStyle = [
    s.btn,
    { backgroundColor: appTheme.colors.bgPill, borderColor: appTheme.colors.borderSubtle },
  ];

  return (
    <View
      style={[s.dockWrap, { bottom: bottomOffset, left: sideOffset, right: sideOffset }]}
      pointerEvents="box-none"
    >
      <View style={s.dock}>
        <TouchableOpacity
          style={pillStyle}
          onPress={onOpenAgents}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={`Abrir agentes. ${sessionsCount} sesiones.`}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        >
          <AntigravityIcon size={14} color={appTheme.colors.accentPrimary} />
          <Text
            style={[s.btnText, { color: appTheme.colors.textPrimary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Agentes
          </Text>
          {sessionsCount > 0 ? (
            <View
              style={[
                s.badge,
                {
                  backgroundColor: appTheme.colors.accentPrimary,
                  borderColor: appTheme.colors.accentPrimaryBorder,
                },
              ]}
            >
              <Text style={[s.badgeText, { color: appTheme.planet.badgeTextColor }]}>
                {sessionsCount > 99 ? '99+' : sessionsCount}
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>

        <TouchableOpacity
          style={pillStyle}
          onPress={onOpenProjects}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Abrir proyectos y roadmaps"
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        >
          <ClipboardIcon size={14} color={appTheme.colors.accentWarm} />
          <Text
            style={[s.btnText, { color: appTheme.colors.textPrimary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Proyectos
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={pillStyle}
          onPress={onOpenExtensions}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Abrir modulos y personalizacion"
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        >
          <SparklesIcon size={14} color={appTheme.colors.accentSecondary} />
          <Text
            style={[s.btnText, { color: appTheme.colors.textPrimary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Modulos{extensionsCount > 0 ? ` (${extensionsCount})` : ''}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            pillStyle,
            {
              borderColor: appTheme.colors.accentPrimaryBorder,
              backgroundColor: appTheme.colors.bgSheet,
            },
          ]}
          onPress={onOpenConsole}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Abrir consola de sistema y perfiles"
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        >
          <TerminalIcon size={14} color={appTheme.colors.accentPrimary} />
          <Text
            style={[s.consoleText, { color: appTheme.colors.textPrimary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
          >
            Consola
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const s = StyleSheet.create({
  dockWrap: { position: 'absolute', alignItems: 'center' },
  dock: {
    width: '100%',
    maxWidth: 440,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  btn: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
    minHeight: 44,
    overflow: 'hidden',
  },
  btnText: { flexShrink: 1, fontSize: 12, fontWeight: '600', letterSpacing: 0.1 },
  consoleText: { flexShrink: 1, fontSize: 12, fontWeight: '700', letterSpacing: 0.1 },
  badge: {
    flexShrink: 0,
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderWidth: 1,
  },
  badgeText: { fontSize: 10, fontWeight: '700' },
});
