import React from 'react';
import Svg, { Circle, Line, Path, Polyline, Rect } from 'react-native-svg';

interface IconProps {
  size?: number;
  color?: string;
}

export const SearchIcon: React.FC<IconProps> = ({ size = 16, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="11" cy="11" r="7" stroke={color} strokeWidth="2" />
    <Line x1="20" y1="20" x2="16.2" y2="16.2" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

export const PinIcon: React.FC<IconProps> = ({ size = 14, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 17V22M8 3H16L14.5 9L17.5 13H6.5L9.5 9L8 3Z"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ArchiveIcon: React.FC<IconProps> = ({ size = 14, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="4" width="18" height="4" rx="1" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
    <Path d="M5 8V19C5 19.55 5.45 20 6 20H18C18.55 20 19 19.55 19 19V8" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
    <Polyline points="10 12 14 12" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);
