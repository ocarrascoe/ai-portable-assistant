import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, LinearGradient, Polygon, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useProfileStore } from '../../store/useProfileStore';
import { computeAnimationBudget } from '../../theme/batterySaverPolicy';
import { THEME_WALLPAPERS } from '../../theme/themeWallpapers';
import { useAppTheme } from '../../theme/useAppTheme';

interface ParticleSpec {
  id: number;
  xPct: number;
  yPct: number;
  size: number;
  colorIdx: number;
  duration: number;
  delay: number;
  driftX: number;
  driftY: number;
}

const PARTICLE_COUNT = 10;

export const ThemeAmbientCanvas: React.FC = () => {
  const appTheme = useAppTheme();
  const { width, height } = useWindowDimensions();
  const batterySaverMode = useProfileStore((st) => st.batterySaverMode);
  const isAppActive = useProfileStore((st) => st.isAppActive);
  const hasActiveAgents = useProfileStore((st) => st.hasActiveAgents);

  const budget = useMemo(
    () => computeAnimationBudget({ mode: batterySaverMode, isAppActive, hasActiveAgents }),
    [batterySaverMode, isAppActive, hasActiveAgents],
  );

  const specs = useMemo<ParticleSpec[]>(
    () =>
      Array.from({ length: PARTICLE_COUNT }, (_, idx) => ({
        id: idx,
        xPct: ((idx * 37 + 11) % 92) + 4,
        yPct: ((idx * 53 + 17) % 82) + 8,
        size: appTheme.particleMode === 'stars' ? 2 + (idx % 3) : 4 + (idx % 4) * 1.6,
        colorIdx: idx % appTheme.particleColors.length,
        duration: 4200 + (idx % 5) * 1300,
        delay: (idx % 6) * 650,
        driftX: (idx % 2 === 0 ? 1 : -1) * (10 + (idx % 4) * 5),
        driftY: appTheme.particleMode === 'stars' ? 0 : -(18 + (idx % 4) * 9),
      })),
    [appTheme.particleMode, appTheme.particleColors.length],
  );

  const anims = useRef(
    Array.from({ length: PARTICLE_COUNT }, () => ({
      progress: new Animated.Value(0),
      pulse: new Animated.Value(0.25),
    })),
  ).current;

  useEffect(() => {
    if (!budget.animateParticles) {
      specs.forEach((_, idx) => {
        anims[idx].progress.stopAnimation();
        anims[idx].pulse.stopAnimation();
        anims[idx].pulse.setValue(0.28);
      });
      return;
    }
    const running: Animated.CompositeAnimation[] = [];
    specs.slice(0, budget.particleCount).forEach((spec, idx) => {
      const a = anims[idx];
      a.progress.setValue(0);
      a.pulse.setValue(0.2);

      const moveLoop = Animated.loop(
        Animated.sequence([
          Animated.delay(spec.delay),
          Animated.timing(a.progress, {
            toValue: 1,
            duration: spec.duration,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(a.progress, {
            toValue: 0,
            duration: spec.duration,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ]),
      );

      const pulseLoop = Animated.loop(
        Animated.sequence([
          Animated.delay(spec.delay * 0.6),
          Animated.timing(a.pulse, {
            toValue: appTheme.particleMode === 'sunmotes' ? 0.55 : 0.9,
            duration: Math.round(spec.duration * 0.45),
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(a.pulse, {
            toValue: 0.14,
            duration: Math.round(spec.duration * 0.45),
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );

      moveLoop.start();
      pulseLoop.start();
      running.push(moveLoop, pulseLoop);
    });

    return () => {
      running.forEach((anim) => anim.stop());
    };
  }, [anims, specs, appTheme.id, appTheme.particleMode, budget.animateParticles, budget.particleCount]);

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: appTheme.colors.bgCanvas }]}>
      <Image
        source={THEME_WALLPAPERS[appTheme.id]}
        style={[StyleSheet.absoluteFill, { width: '100%', height: '100%', opacity: appTheme.wallpaperOpacity }]}
        resizeMode="cover"
      />

      <View style={[StyleSheet.absoluteFill, { backgroundColor: appTheme.scrimColor }]} />

      <Svg pointerEvents="none" width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="centerCalmAura" cx="50%" cy="46%" rx="48%" ry="44%">
            <Stop offset="0%" stopColor={appTheme.planet.coreInnerBg} stopOpacity="1" />
            <Stop offset="100%" stopColor={appTheme.colors.bgCanvas} stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id="sunBeamGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop
              offset="0%"
              stopColor={appTheme.id === 'invernadero' ? '#A8C5D8' : '#FCEBC4'}
              stopOpacity={appTheme.isDark ? '0.10' : '0.04'}
            />
            <Stop
              offset="100%"
              stopColor={appTheme.id === 'invernadero' ? '#A8C5D8' : '#FCEBC4'}
              stopOpacity="0"
            />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill="url(#centerCalmAura)" />
        {appTheme.particleMode === 'sunmotes' ? (
          <>
            <Polygon points={`0,0 ${width * 0.38},0 ${width * 0.72},${height} ${width * 0.24},${height}`} fill="url(#sunBeamGrad)" />
            <Polygon points={`${width * 0.14},0 ${width * 0.28},0 ${width * 0.56},${height * 0.85} ${width * 0.42},${height * 0.85}`} fill="url(#sunBeamGrad)" />
          </>
        ) : null}
      </Svg>

      {specs.slice(0, budget.particleCount).map((spec, idx) => {
        const a = anims[idx];
        const color = appTheme.particleColors[spec.colorIdx];
        const left = (spec.xPct / 100) * width;
        const top = (spec.yPct / 100) * height;
        const translateX = a.progress.interpolate({ inputRange: [0, 1], outputRange: [0, spec.driftX] });
        const translateY = a.progress.interpolate({ inputRange: [0, 1], outputRange: [0, spec.driftY] });
        const scale = a.pulse.interpolate({ inputRange: [0.14, 0.9], outputRange: [0.75, 1.25] });

        return (
          <Animated.View
            key={`${appTheme.id}-p-${spec.id}`}
            style={[
              s.particle,
              {
                left,
                top,
                width: spec.size,
                height: spec.size,
                borderRadius: spec.size / 2,
                backgroundColor: color,
                shadowColor: color,
                shadowRadius: spec.size * 1.4,
                shadowOpacity: appTheme.isDark ? 0.75 : 0.14,
                opacity: a.pulse,
                transform: [{ translateX }, { translateY }, { scale }],
              },
            ]}
          />
        );
      })}
    </View>
  );
};

const s = StyleSheet.create({
  particle: {
    position: 'absolute',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.75,
  },
});
