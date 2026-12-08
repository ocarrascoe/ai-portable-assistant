import React from 'react';
import Svg, { Path } from 'react-native-svg';

interface ModelIconProps {
  size?: number;
  color?: string;
}

/**
 * Official Google Gemini 4-Pointed Sparkle Star Glyph
 */
export const GeminiIcon: React.FC<ModelIconProps> = ({ size = 14, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 2C12 7.52285 7.52285 12 2 12C7.52285 12 12 16.4772 12 22C12 16.4772 16.4772 12 22 12C16.4772 12 12 7.52285 12 2Z"
      fill={color}
    />
  </Svg>
);

/**
 * Official Anthropic Claude Multi-Ray Sunburst Asterisk Glyph
 */
export const ClaudeIcon: React.FC<ModelIconProps> = ({ size = 14, color = '#f97316' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M13.2 2H10.8L11.5 8.8L6.8 3.8L5.1 5.5L10.1 10.2L3.3 9.5V11.9L10.1 12.6L5.1 17.3L6.8 19L11.5 14L10.8 20.8H13.2L12.5 14L17.2 19L18.9 17.3L13.9 12.6L20.7 11.9V9.5L13.9 10.2L18.9 5.5L17.2 3.8L12.5 8.8L13.2 2Z"
      fill={color}
    />
  </Svg>
);
