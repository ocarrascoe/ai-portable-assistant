import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, View, Animated, Easing, Pressable, TouchableOpacity } from 'react-native';
import Svg, { Ellipse } from 'react-native-svg';
import { useProfileStore } from '../store/useProfileStore';
import { computeAnimationBudget } from '../theme/batterySaverPolicy';
import { useAppTheme } from '../theme/useAppTheme';
import { FaceState } from '../types/aipa';
import { AudioWaveform } from './AudioWaveform';
import { CoreNotificationBeacon } from './galaxy/CoreNotificationBeacon';
import { UnreadConversationItem } from './UnreadGloboStack';

interface AnimatedFaceProps {
  state: FaceState;
  personalOnline?: boolean;
  ikeaOnline?: boolean;
  statusMessage?: string;
  size?: number;
  onPressIn?: () => void;
  onPressOut?: () => void;
  onPress?: () => void;
  onCancel?: () => void;
  showStateContainer?: boolean;
  unreadCompletions?: UnreadConversationItem[];
  onOpenUnread?: (item: UnreadConversationItem) => void;
}

export const AnimatedFace: React.FC<AnimatedFaceProps> = ({
  state,
  personalOnline = true,
  ikeaOnline = true,
  statusMessage,
  size = 200,
  onPressIn,
  onPressOut,
  onPress,
  onCancel,
  showStateContainer = true,
  unreadCompletions = [],
  onOpenUnread,
}) => {
  const appTheme = useAppTheme();
  const batterySaverMode = useProfileStore((st) => st.batterySaverMode);
  const isAppActive = useProfileStore((st) => st.isAppActive);
  const hasActiveAgents = useProfileStore((st) => st.hasActiveAgents);
  const budget = useMemo(
    () => computeAnimationBudget({ mode: batterySaverMode, isAppActive, hasActiveAgents, faceState: state }),
    [batterySaverMode, isAppActive, hasActiveAgents, state],
  );
  const eyeBlink = useRef(new Animated.Value(1)).current;
  const mouthScale = useRef(new Animated.Value(1)).current;
  const glowPulse = useRef(new Animated.Value(0.4)).current;
  const floatAnim = useRef(new Animated.Value(0)).current;
  const pressScale = useRef(new Animated.Value(1)).current;
  const rippleScale = useRef(new Animated.Value(1)).current;
  const rippleOpacity = useRef(new Animated.Value(0)).current;

  // Eye blinking loop (paused when app is backgrounded)
  useEffect(() => {
    if (!isAppActive || budget.tier === 'paused') {
      eyeBlink.setValue(1);
      return;
    }
    const blinkLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(budget.animateHalos ? 3500 : 7500),
        Animated.timing(eyeBlink, { toValue: 0.1, duration: 120, useNativeDriver: true }),
        Animated.timing(eyeBlink, { toValue: 1, duration: 150, useNativeDriver: true }),
      ])
    );
    blinkLoop.start();
    return () => blinkLoop.stop();
  }, [isAppActive, budget.tier, budget.animateHalos, eyeBlink]);

  // Floating gentle breathing animation (paused in background or battery-saver IDLE)
  useEffect(() => {
    if (!budget.animateAmbientFloat) {
      floatAnim.stopAnimation();
      Animated.timing(floatAnim, { toValue: 0, duration: 250, useNativeDriver: true }).start();
      return;
    }
    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: -5,
          duration: 2000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 5,
          duration: 2000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    floatLoop.start();
    return () => floatLoop.stop();
  }, [budget.animateAmbientFloat, floatAnim]);

  // Reactive animation based on FaceState with explicit cleanup
  useEffect(() => {
    const activeLoops: Animated.CompositeAnimation[] = [];
    if (!isAppActive || (!budget.animateHalos && (state === 'IDLE' || state === 'ERROR'))) {
      rippleOpacity.setValue(0);
      rippleScale.setValue(1);
      glowPulse.setValue(0.32);
      mouthScale.setValue(1);
      return;
    }
    if (state === 'LISTENING') {
      const glow = Animated.loop(
        Animated.sequence([
          Animated.timing(glowPulse, { toValue: 0.95, duration: 350, useNativeDriver: true }),
          Animated.timing(glowPulse, { toValue: 0.35, duration: 350, useNativeDriver: true }),
        ])
      );
      const ripple = Animated.loop(
        Animated.parallel([
          Animated.timing(rippleScale, { toValue: 1.4, duration: 1000, useNativeDriver: true }),
          Animated.sequence([
            Animated.timing(rippleOpacity, { toValue: 0.6, duration: 200, useNativeDriver: true }),
            Animated.timing(rippleOpacity, { toValue: 0, duration: 800, useNativeDriver: true }),
          ]),
        ])
      );
      glow.start();
      ripple.start();
      activeLoops.push(glow, ripple);
    } else if (state === 'SPEAKING') {
      rippleOpacity.setValue(0);
      const mouth = Animated.loop(
        Animated.sequence([
          Animated.timing(mouthScale, { toValue: 1.8, duration: 180, useNativeDriver: true }),
          Animated.timing(mouthScale, { toValue: 0.8, duration: 180, useNativeDriver: true }),
        ])
      );
      mouth.start();
      activeLoops.push(mouth);
    } else if (state === 'WORKING') {
      rippleOpacity.setValue(0);
      rippleScale.setValue(1);
      const glow = Animated.loop(
        Animated.sequence([
          Animated.timing(glowPulse, { toValue: 1, duration: 650, useNativeDriver: true }),
          Animated.timing(glowPulse, { toValue: 0.35, duration: 650, useNativeDriver: true }),
        ])
      );
      const mouth = Animated.loop(
        Animated.sequence([
          Animated.timing(mouthScale, { toValue: 1.25, duration: 900, useNativeDriver: true }),
          Animated.timing(mouthScale, { toValue: 0.85, duration: 900, useNativeDriver: true }),
        ])
      );
      const ripple = Animated.loop(
        Animated.parallel([
          Animated.timing(rippleScale, { toValue: 1.24, duration: 1400, useNativeDriver: true }),
          Animated.sequence([
            Animated.timing(rippleOpacity, { toValue: 0.45, duration: 350, useNativeDriver: true }),
            Animated.timing(rippleOpacity, { toValue: 0, duration: 1050, useNativeDriver: true }),
          ]),
        ])
      );
      glow.start();
      mouth.start();
      ripple.start();
      activeLoops.push(glow, mouth, ripple);
    } else if (state === 'THINKING' || state === 'WAITING') {
      rippleOpacity.setValue(0);
      const glow = Animated.loop(
        Animated.sequence([
          Animated.timing(glowPulse, { toValue: 0.8, duration: 700, useNativeDriver: true }),
          Animated.timing(glowPulse, { toValue: 0.3, duration: 700, useNativeDriver: true }),
        ])
      );
      glow.start();
      activeLoops.push(glow);
    } else {
      rippleOpacity.setValue(0);
      rippleScale.setValue(1);
      Animated.timing(glowPulse, { toValue: 0.4, duration: 300, useNativeDriver: true }).start();
      Animated.timing(mouthScale, { toValue: 1.0, duration: 300, useNativeDriver: true }).start();
    }
    return () => {
      activeLoops.forEach((anim) => anim.stop());
    };
  }, [state, isAppActive, budget.animateHalos, glowPulse, mouthScale, rippleOpacity, rippleScale]);

  const handlePressIn = () => {
    Animated.spring(pressScale, {
      toValue: 0.94,
      useNativeDriver: true,
      friction: 6,
    }).start();
    onPressIn?.();
  };

  const handlePressOut = () => {
    Animated.spring(pressScale, {
      toValue: 1.0,
      useNativeDriver: true,
      friction: 6,
    }).start();
    onPressOut?.();
  };

  const getGlowColor = () => {
    switch (state) {
      case 'LISTENING': return appTheme.planet.listeningColor;
      case 'THINKING': return appTheme.planet.thinkingColor;
      case 'WAITING': return appTheme.planet.waitingColor;
      case 'WORKING': return appTheme.planet.activeColor;
      case 'SPEAKING': return appTheme.planet.speakingColor;
      case 'ERROR': return appTheme.planet.errorColor;
      default: return appTheme.planet.ringColor;
    }
  };

  const scaleRatio = size / 200;
  const eyeHeight = (state === 'THINKING' ? 8 : state === 'WORKING' ? 18 : state === 'ERROR' ? 16 : 32) * scaleRatio;
  const eyeWidth = 20 * scaleRatio;
  const eyeGap = 48 * scaleRatio;
  const mouthWidth = (state === 'LISTENING' ? 36 : 48) * scaleRatio;
  const mouthHeight = (state === 'SPEAKING' ? 14 : state === 'ERROR' ? 4 : 8) * scaleRatio;

  const getDefaultHelperText = () => {
    switch (state) {
      case 'LISTENING': return 'Grabando voz... Suelta para enviar';
      case 'THINKING': return 'Interpretando comando...';
      case 'WAITING': return 'Esperando confirmación...';
      case 'WORKING': return 'Agente trabajando en tu tarea...';
      case 'SPEAKING': return 'Respondiendo...';
      case 'ERROR': return 'Error en la operación';
      default: return 'Toca para hablar';
    }
  };

  return (
    <View style={styles.container}>
      {/* Pressable Interactive Face + synchronized notification beacon */}
      <View style={[styles.pressableContainer, { width: size, height: size }]}>
        <Pressable
          onPressIn={onPressIn ? handlePressIn : undefined}
          onPressOut={onPressOut ? handlePressOut : undefined}
          onPress={onPress}
          style={styles.pressableContainer}
        >
        {/* Ripple Expanding Aura Ring */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.rippleRing,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              borderColor: getGlowColor(),
              transform: [{ scale: rippleScale }],
              opacity: rippleOpacity,
            },
          ]}
        />

        {/* Tilted Planetary Astrolabe Ring */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.planetaryRingWrap,
            {
              width: size * 1.48,
              height: size * 0.56,
              left: -(size * 0.24),
              top: size * 0.22,
              transform: [{ translateY: floatAnim }, { rotate: '-14deg' }],
            },
          ]}
        >
          <Svg width={size * 1.48} height={size * 0.56}>
            <Ellipse
              cx={(size * 1.48) / 2}
              cy={(size * 0.56) / 2}
              rx={size * 0.68}
              ry={size * 0.21}
              stroke={getGlowColor()}
              strokeOpacity={0.34}
              strokeWidth={1.6}
              fill="none"
            />
          </Svg>
        </Animated.View>

        {/* Outer Glowing Head Container */}
        <Animated.View
          style={[
            styles.faceWrapper,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: appTheme.planet.coreBg,
              borderColor: getGlowColor(),
              transform: [
                { translateY: floatAnim },
                { scale: pressScale },
              ],
              shadowColor: getGlowColor(),
              shadowOpacity: appTheme.isDark ? 0.6 : 0.12,
              shadowRadius: appTheme.isDark ? 22 : 10,
            },
          ]}
        >
          {/* Face Elements */}
          <View style={[styles.face, { gap: 24 * scaleRatio }]}>
            {/* Eyes Row */}
            <View style={[styles.eyesRow, { gap: eyeGap }]}>
              {/* Left Eye */}
              <Animated.View
                style={[
                  styles.eye,
                  {
                    width: eyeWidth,
                    height: eyeHeight,
                    backgroundColor: getGlowColor(),
                    shadowOpacity: appTheme.isDark ? 0.8 : 0,
                    transform: [{ scaleY: eyeBlink }],
                  },
                ]}
              />
              {/* Right Eye */}
              <Animated.View
                style={[
                  styles.eye,
                  {
                    width: eyeWidth,
                    height: eyeHeight,
                    backgroundColor: getGlowColor(),
                    shadowOpacity: appTheme.isDark ? 0.8 : 0,
                    transform: [{ scaleY: eyeBlink }],
                  },
                ]}
              />
            </View>

            {/* Mouth / Waveform */}
            {state === 'LISTENING' ? (
              <AudioWaveform
                active={true}
                barCount={5}
                minHeight={4}
                maxHeight={18 * scaleRatio}
                showStatusText={false}
                activeColor={appTheme.planet.listeningColor}
                idleColor={appTheme.colors.textMuted}
              />
            ) : (
              <Animated.View
                style={[
                  styles.mouth,
                  {
                    backgroundColor: getGlowColor(),
                    shadowOpacity: appTheme.isDark ? 0.8 : 0,
                    height: mouthHeight,
                    width: mouthWidth,
                    borderRadius: state === 'SPEAKING' ? 10 : 6,
                    transform: [{ scaleY: mouthScale }],
                  },
                ]}
              />
            )}
          </View>
        </Animated.View>
        </Pressable>
        {unreadCompletions.length > 0 && onOpenUnread ? (
          <CoreNotificationBeacon
            items={unreadCompletions}
            planetSize={size}
            onOpen={onOpenUnread}
            floatAnim={floatAnim}
            pressScale={pressScale}
          />
        ) : null}
      </View>

      {/* State label & subtext */}
      {showStateContainer && (
        <View style={styles.stateContainer}>
          <Text style={[styles.stateText, { color: getGlowColor(), fontSize: size < 160 ? 13 : 15 }]}>
            {state === 'WORKING' ? 'TRABAJANDO' : state}
          </Text>
          {state === 'LISTENING' ? (
            <View style={styles.listeningWrap}>
              <AudioWaveform
                active={true}
                barCount={0}
                showStatusText={true}
                activeColor={appTheme.planet.listeningColor}
              />
              {onCancel && (
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={onCancel}
                  activeOpacity={0.7}
                  hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
                  accessibilityRole="button"
                  accessibilityLabel="Cancelar grabación"
                >
                  <Text style={styles.cancelBtnIcon}>✕</Text>
                  <Text style={styles.cancelBtnText}>Cancelar</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <Text style={[styles.statusMessage, { color: appTheme.colors.textSecondary, fontSize: size < 160 ? 11 : 12 }]} numberOfLines={2}>
              {statusMessage || getDefaultHelperText()}
            </Text>
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  statusBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusLabel: {
    color: '#94a3b8',
    fontSize: 10,
    fontWeight: '500',
  },
  pressableContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rippleRing: {
    position: 'absolute',
    borderWidth: 3,
  },
  planetaryRingWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  faceWrapper: {
    backgroundColor: '#0f172a',
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 22,
    elevation: 10,
  },
  face: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyesRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  eye: {
    borderRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 8,
  },
  mouth: {
    borderRadius: 6,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 6,
  },
  stateContainer: {
    alignItems: 'center',
    marginTop: 16,
    paddingHorizontal: 16,
  },
  stateText: {
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  statusMessage: {
    color: '#94a3b8',
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 16,
  },
  listeningWrap: {
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  cancelBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    paddingVertical: 5,
    paddingHorizontal: 14,
    borderRadius: 16,
    marginTop: 6,
  },
  cancelBtnIcon: {
    color: '#f87171',
    fontSize: 10,
    fontWeight: '800',
  },
  cancelBtnText: {
    color: '#fca5a5',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
});
