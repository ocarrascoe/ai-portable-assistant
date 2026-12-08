import React from 'react';
import Svg, { Path, Rect, Circle, Line } from 'react-native-svg';

interface IconProps {
  size?: number;
  color?: string;
}

export const PlugIcon: React.FC<IconProps> = ({ size = 18, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M12 22V17M9 8V2M15 8V2M6 8H18V13C18 15.2091 16.2091 17 14 17H10C7.79086 17 6 15.2091 6 13V8Z" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const LightbulbIcon: React.FC<IconProps> = ({ size = 18, color = '#eab308' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M9 18H15M10 22H14M12 2C7.58172 2 4 5.58172 4 10C4 12.6586 5.29792 15.0134 7.2974 16.4801C7.86877 16.8993 8.2 17.5649 8.2 18.2727V18.5H15.8V18.2727C15.8 17.5649 16.1312 16.8993 16.7026 16.4801C18.7021 15.0134 20 12.6586 20 10C20 5.58172 16.4183 2 12 2Z" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const MonitorIcon: React.FC<IconProps> = ({ size = 18, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="2" y="3" width="20" height="14" rx="2" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="8" y1="21" x2="16" y2="21" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="12" y1="17" x2="12" y2="21" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const VacuumIcon: React.FC<IconProps> = ({ size = 18, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Circle cx="12" cy="8" r="2.5" stroke={color} strokeWidth="1.5" />
    <Line x1="8" y1="16" x2="16" y2="16" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
  </Svg>
);

export const WindIcon: React.FC<IconProps> = ({ size = 18, color = '#34d399' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M9.59 4.59A2 2 0 1 1 11 8H2M12.59 19.41A2 2 0 1 0 14 16H2M17.73 7.73A2.5 2.5 0 1 1 19.5 12H2" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ThermometerIcon: React.FC<IconProps> = ({ size = 15, color = '#f87171' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M14 14.76V3.5C14 2.12 12.88 1 11.5 1S9 2.12 9 3.5V14.76C7.24 16.02 6.53 18.3 7.35 20.31C8.17 22.32 10.3 23.57 12.47 23.28C14.64 22.99 16.32 21.24 16.48 19.06C16.64 16.88 15.24 15.01 14 14.76Z" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const DropletIcon: React.FC<IconProps> = ({ size = 15, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M12 2.69L6.5 9.17C4 12.13 4 15.7 6.5 18.66C9 21.62 13 21.62 15.5 18.66C18 15.7 18 12.13 15.5 9.17L12 2.69Z" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const LeafIcon: React.FC<IconProps> = ({ size = 15, color = '#34d399' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2C19 4 19.5 7.5 18.4 13.2A7 7 0 0 1 11 20ZM2 21C5 20 8 18 10 14" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const MoonIcon: React.FC<IconProps> = ({ size = 18, color = '#a78bfa' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ZapIcon: React.FC<IconProps> = ({ size = 18, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M13 2L3 14H12L11 22L21 10H12L13 2Z" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);
