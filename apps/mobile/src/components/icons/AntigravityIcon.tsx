import React from 'react';
import Svg, { Path, Circle, Defs, LinearGradient, Stop } from 'react-native-svg';

interface IconProps {
  size?: number;
  color?: string;
  glow?: boolean;
}

/**
 * Official Antigravity Quantum Delta Glyph
 * Represents Google Antigravity's autonomous agent architecture:
 * Inverted gravity lift, levitating nucleus, and kinetic vector rails.
 */
export const AntigravityIcon: React.FC<IconProps> = ({
  size = 20,
  color = '#38bdf8',
  glow = false,
}) => {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Defs>
        <LinearGradient id="agGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <Stop offset="0%" stopColor={color} stopOpacity="0.7" />
          <Stop offset="100%" stopColor={color} stopOpacity="1" />
        </LinearGradient>
      </Defs>

      {/* Upward Levitation Delta */}
      <Path
        d="M12 2.5L21 19.5H3L12 2.5Z"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={glow ? 'rgba(56, 189, 248, 0.15)' : 'none'}
      />

      {/* Inner Inverted Singularity / Anti-Gravity Core */}
      <Path
        d="M12 8.5L16.5 16.5H7.5L12 8.5Z"
        stroke={color}
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.85}
      />

      {/* Center Quantum Pulse Particle */}
      <Circle cx="12" cy="13.8" r="1.4" fill={color} />
    </Svg>
  );
};
