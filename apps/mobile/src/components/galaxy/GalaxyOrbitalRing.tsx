import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse } from 'react-native-svg';
import { useProfileStore } from '../../store/useProfileStore';
import { computeAnimationBudget } from '../../theme/batterySaverPolicy';
import { useAppTheme } from '../../theme/useAppTheme';

interface Props {
  orbitRadius: number;
  orbitRy?: number;
}

export const GalaxyOrbitalRing: React.FC<Props> = ({ orbitRadius, orbitRy }) => {
  const appTheme = useAppTheme();
  const batterySaverMode = useProfileStore((st) => st.batterySaverMode);
  const isAppActive = useProfileStore((st) => st.isAppActive);
  const hasActiveAgents = useProfileStore((st) => st.hasActiveAgents);
  const budget = useMemo(
    () => computeAnimationBudget({ mode: batterySaverMode, isAppActive, hasActiveAgents }),
    [batterySaverMode, isAppActive, hasActiveAgents],
  );
  const spinAnim = useRef(new Animated.Value(0)).current;
  const ry = orbitRy ?? orbitRadius;
  const width = orbitRadius * 2 + 56;
  const height = ry * 2 + 56;
  const cx = width / 2;
  const cy = height / 2;

  useEffect(() => {
    if (!budget.animateOrbital) {
      spinAnim.stopAnimation();
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 14000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(spinAnim, {
          toValue: 0,
          duration: 14000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [spinAnim, budget.animateOrbital]);

  const subtleRotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['-3deg', '3deg'],
  });
  const subtleScale = spinAnim.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.99, 1.015, 0.99],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        s.container,
        {
          width,
          height,
          marginLeft: -cx,
          marginTop: -cy,
          transform: [{ rotate: subtleRotate }, { scale: subtleScale }],
        },
      ]}
    >
      <Svg width={width} height={height}>
        <Ellipse
          cx={cx}
          cy={cy}
          rx={orbitRadius}
          ry={ry}
          stroke={appTheme.orbitPrimary}
          strokeWidth="1.25"
          strokeDasharray="5, 9"
          fill="none"
        />
        <Ellipse
          cx={cx}
          cy={cy}
          rx={orbitRadius + 18}
          ry={ry + 16}
          stroke={appTheme.orbitSecondary}
          strokeWidth="1"
          strokeDasharray="2, 10"
          fill="none"
        />
        <Circle cx={cx - orbitRadius} cy={cy} r={2.8} fill={appTheme.colors.accentWarm} opacity={0.6} />
        <Circle cx={cx + orbitRadius} cy={cy} r={2.8} fill={appTheme.colors.accentPrimary} opacity={0.6} />
        <Circle cx={cx} cy={cy - ry - 16} r={2} fill={appTheme.colors.accentSecondary} opacity={0.45} />
      </Svg>
    </Animated.View>
  );
};

const s = StyleSheet.create({
  container: { position: 'absolute', left: '50%', top: '50%', alignItems: 'center', justifyContent: 'center' },
});
