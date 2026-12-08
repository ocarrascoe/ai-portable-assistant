import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Stop } from 'react-native-svg';

interface Point {
  x: number;
  y: number;
}

interface Props {
  from: Point;
  to: Point;
  color?: string;
  active?: boolean;
  canvasSize?: number;
}

export const OrbitalBeam: React.FC<Props> = ({
  from,
  to,
  color = '#c084fc',
  active = true,
  canvasSize = 360,
}) => {
  const pulseAnim = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    if (!active) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.95, duration: 650, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 0.3, duration: 650, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, pulseAnim]);

  const half = canvasSize / 2;
  const x1 = half + from.x;
  const y1 = half + from.y;
  const x2 = half + to.x;
  const y2 = half + to.y;
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.beamLayer, { width: canvasSize, height: canvasSize, opacity: pulseAnim }]}
    >
      <Svg width={canvasSize} height={canvasSize}>
        <Defs>
          <LinearGradient id="beamGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#38bdf8" stopOpacity="0.85" />
            <Stop offset="100%" stopColor={color} stopOpacity="0.95" />
          </LinearGradient>
        </Defs>
        <Line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke="url(#beamGrad)"
          strokeWidth={active ? 2.2 : 1.2}
          strokeDasharray="5, 5"
        />
        {active && <Circle cx={midX} cy={midY} r={3.5} fill={color} />}
      </Svg>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  beamLayer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
});
