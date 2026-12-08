import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';
import { UnreadConversationItem } from '../UnreadGloboStack';

interface Props {
  items: UnreadConversationItem[];
  planetSize: number;
  onOpen: (item: UnreadConversationItem) => void;
  floatAnim?: Animated.Value;
  pressScale?: Animated.Value;
}

export const CoreNotificationBeacon: React.FC<Props> = ({
  items, planetSize, onOpen, floatAnim, pressScale,
}) => {
  const appTheme = useAppTheme();
  const accent = appTheme.planet.speakingColor;
  const pulse = useRef(new Animated.Value(0)).current;
  const badgeScale = useRef(new Animated.Value(0.85)).current;

  useEffect(() => {
    if (items.length === 0) return;
    Animated.spring(badgeScale, { toValue: 1, friction: 6, tension: 90, useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1500, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 0, useNativeDriver: true }),
        Animated.delay(450),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [items.length, pulse, badgeScale]);

  if (items.length === 0) return null;

  const latest = items[0];
  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1.0, 1.28] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0.0, 0.72, 0.0] });
  const haloSize = planetSize + 10;
  const label = items.length === 1 ? `${latest.workspace} listo` : `${items.length} listos`;
  const motionTransform = [
    ...(floatAnim ? [{ translateY: floatAnim }] : []),
    ...(pressScale ? [{ scale: pressScale }] : []),
  ];

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[s.overlay, { width: planetSize, height: planetSize, transform: motionTransform }]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          s.pulseRing,
          { borderColor: accent, width: haloSize, height: haloSize, borderRadius: haloSize / 2, opacity: ringOpacity, transform: [{ scale: ringScale }] },
        ]}
      />
      <View
        pointerEvents="none"
        style={[s.staticHalo, { borderColor: accent, shadowColor: accent, width: haloSize, height: haloSize, borderRadius: haloSize / 2 }]}
      />
      <Animated.View style={[s.badgeAnchor, { transform: [{ scale: badgeScale }] }]}>
        <TouchableOpacity
          style={[s.badgePill, { backgroundColor: appTheme.colors.bgSheet, borderColor: accent, shadowColor: accent }]}
          activeOpacity={0.8}
          onPress={() => onOpen(latest)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={`Abrir respuesta no leida: ${latest.title}`}
        >
          <View style={[s.countCircle, { backgroundColor: accent }]}><Text style={[s.countText, { color: appTheme.planet.badgeTextColor }]}>{items.length}</Text></View>
          <Text style={[s.badgeLabel, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>{label}</Text>
        </TouchableOpacity>
      </Animated.View>
    </Animated.View>
  );
};

const s = StyleSheet.create({
  overlay: { position: 'absolute', alignItems: 'center', justifyContent: 'center', zIndex: 30 },
  pulseRing: { position: 'absolute', borderWidth: 2, borderColor: '#10b981' },
  staticHalo: {
    position: 'absolute',
    borderWidth: 1.5,
    borderColor: 'rgba(16, 185, 129, 0.65)',
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.55,
    shadowRadius: 12,
  },
  badgeAnchor: { position: 'absolute', top: -6, right: -14, zIndex: 40 },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(9, 25, 22, 0.96)',
    borderWidth: 1,
    borderColor: '#10b981',
    borderRadius: 999,
    paddingVertical: 5,
    paddingLeft: 5,
    paddingRight: 10,
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.45,
    shadowRadius: 8,
    elevation: 8,
  },
  countCircle: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#10b981',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  countText: { color: '#04130f', fontSize: 11, fontWeight: '800' },
  badgeLabel: { color: '#a7f3d0', fontSize: 11, fontWeight: '700', maxWidth: 112 },
});
