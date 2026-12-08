import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Ellipse } from 'react-native-svg';
import type { AppTabId, VisibleTabDescriptor } from '../api/aipaClient';
import type { AppTheme } from '../theme/themes';

export type OrbVisualState = 'idle' | 'running' | 'waiting' | 'error' | 'offline';

interface OrbitalHubProps {
  theme: AppTheme;
  orbState: OrbVisualState;
  agentProvider: string;
  profileLabel: string;
  tabs: VisibleTabDescriptor[];
  activeTab: AppTabId;
  pendingApprovalsCount: number;
  runningSessionsCount: number;
  onSelectTab: (tab: AppTabId) => void;
  onPressOrb: () => void;
}

export const OrbitalHub: React.FC<OrbitalHubProps> = ({
  theme,
  orbState,
  agentProvider,
  profileLabel,
  tabs,
  activeTab,
  pendingApprovalsCount,
  runningSessionsCount,
  onSelectTab,
  onPressOrb,
}) => {
  const floatAnim = useRef(new Animated.Value(0)).current;
  const blinkAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: -5,
          duration: 2100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 5,
          duration: 2100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    floatLoop.start();
    return () => floatLoop.stop();
  }, [floatAnim]);

  useEffect(() => {
    const blinkLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(3800),
        Animated.timing(blinkAnim, { toValue: 0.12, duration: 110, useNativeDriver: true }),
        Animated.timing(blinkAnim, { toValue: 1, duration: 140, useNativeDriver: true }),
      ]),
    );
    blinkLoop.start();
    return () => blinkLoop.stop();
  }, [blinkAnim]);

  const glowColor = resolveGlowColor(theme, orbState);
  const statusText = resolveStatusLabel(orbState, runningSessionsCount, pendingApprovalsCount);

  return (
    <View style={styles.container}>
      <View style={styles.metaRow}>
        <View
          style={[
            styles.metaPill,
            { backgroundColor: theme.colors.bgPill, borderColor: theme.colors.borderSubtle },
          ]}
        >
          <View style={[styles.statusDot, { backgroundColor: glowColor }]} />
          <Text style={[styles.metaText, { color: theme.colors.textPrimary }]} numberOfLines={1}>
            {profileLabel}
          </Text>
        </View>
        <View
          style={[
            styles.metaPill,
            { backgroundColor: theme.colors.bgPill, borderColor: theme.colors.borderSubtle },
          ]}
        >
          <Text style={[styles.metaText, { color: theme.colors.textSecondary }]} numberOfLines={1}>
            Agente: {agentProvider}
          </Text>
        </View>
      </View>

      <Pressable
        onPress={onPressOrb}
        accessibilityRole="button"
        accessibilityLabel={`Estado de AIPA: ${statusText}`}
        style={styles.orbPressable}
      >
        <Animated.View style={[styles.orbWrapper, { transform: [{ translateY: floatAnim }] }]}>
          <Svg width={216} height={140} viewBox="0 0 216 140" style={styles.ringSvg}>
            <Ellipse
              cx={108}
              cy={70}
              rx={98}
              ry={34}
              stroke={glowColor}
              strokeOpacity={0.42}
              strokeWidth={1.8}
              fill="none"
              transform="rotate(-14 108 70)"
            />
          </Svg>

          <View
            style={[
              styles.planetCore,
              {
                backgroundColor: theme.planet.orbHeadBg,
                borderColor: glowColor,
                shadowColor: glowColor,
              },
            ]}
          >
            <View style={styles.eyesRow}>
              <Animated.View
                style={[
                  styles.eye,
                  { backgroundColor: glowColor, transform: [{ scaleY: blinkAnim }] },
                ]}
              />
              <Animated.View
                style={[
                  styles.eye,
                  { backgroundColor: glowColor, transform: [{ scaleY: blinkAnim }] },
                ]}
              />
            </View>
            <View style={[styles.mouth, { backgroundColor: glowColor }]} />
          </View>
        </Animated.View>
      </Pressable>

      <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>{statusText}</Text>

      <View style={styles.satellitesGrid}>
        {tabs.map((tab) => {
          const isSelected = tab.id === activeTab;
          const badgeCount =
            tab.id === 'approvals'
              ? pendingApprovalsCount
              : tab.id === 'agents'
                ? runningSessionsCount
                : 0;

          return (
            <Pressable
              key={tab.id}
              onPress={() => onSelectTab(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              style={[
                styles.satellitePill,
                {
                  backgroundColor: isSelected
                    ? theme.colors.activeChipBg
                    : theme.colors.bgCard,
                  borderColor: isSelected
                    ? theme.colors.activeChipBorder
                    : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.satelliteTitle,
                  {
                    color: isSelected
                      ? theme.colors.activeChipText
                      : theme.colors.textPrimary,
                  },
                ]}
                numberOfLines={1}
              >
                {tab.label}
              </Text>
              {badgeCount > 0 ? (
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor:
                        tab.id === 'approvals'
                          ? theme.planet.waitingColor
                          : theme.planet.activeColor,
                    },
                  ]}
                >
                  <Text style={[styles.badgeText, { color: theme.planet.badgeTextColor }]}>
                    {badgeCount}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

function resolveGlowColor(theme: AppTheme, state: OrbVisualState): string {
  switch (state) {
    case 'running':
      return theme.planet.activeColor;
    case 'waiting':
      return theme.planet.waitingColor;
    case 'error':
      return theme.planet.errorColor;
    case 'offline':
      return theme.colors.textMuted;
    case 'idle':
    default:
      return theme.planet.ringColor;
  }
}

function resolveStatusLabel(
  state: OrbVisualState,
  runningCount: number,
  waitingCount: number,
): string {
  if (state === 'offline') return 'Sin perfil conectado';
  if (waitingCount > 0) return `${waitingCount} permiso(s) pendiente(s)`;
  if (runningCount > 0) return `${runningCount} sesion(es) activa(s)`;
  if (state === 'error') return 'Error de conexion con el broker';
  return 'Listo y en espera';
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    gap: 10,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '90%',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  metaText: {
    fontSize: 12,
    fontWeight: '600',
  },
  orbPressable: {
    minWidth: 140,
    minHeight: 140,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbWrapper: {
    width: 216,
    height: 140,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringSvg: {
    position: 'absolute',
  },
  planetCore: {
    width: 108,
    height: 108,
    borderRadius: 54,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    shadowOpacity: 0.45,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
  },
  eyesRow: {
    flexDirection: 'row',
    gap: 20,
    alignItems: 'center',
  },
  eye: {
    width: 12,
    height: 18,
    borderRadius: 6,
  },
  mouth: {
    width: 28,
    height: 4,
    borderRadius: 2,
    opacity: 0.9,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '500',
  },
  satellitesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  satellitePill: {
    minHeight: 44,
    minWidth: 88,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  satelliteTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
