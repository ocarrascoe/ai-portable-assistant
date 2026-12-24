import React from 'react';
import Svg, { Path, Rect, Circle, Line } from 'react-native-svg';

interface IconProps {
  size?: number;
  color?: string;
}

export const RefreshIcon: React.FC<IconProps> = ({ size = 16, color = '#cbd5e1' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M21 12A9 9 0 0 0 6 5.3L3 8M3 3V8H8M3 12A9 9 0 0 0 18 18.7L21 16M21 21V16H16"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const CloseIcon: React.FC<IconProps> = ({ size = 16, color = '#cbd5e1' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="18" y1="6" x2="6" y2="18" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="6" y1="6" x2="18" y2="18" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 18, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M15 18L9 12L15 6"
      stroke={color}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 18, color = '#64748b' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 18L15 12L9 6"
      stroke={color}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ChevronDownIcon: React.FC<IconProps> = ({ size = 18, color = '#ffffff' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M6 9L12 15L18 9"
      stroke={color}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const MicIcon: React.FC<IconProps> = ({ size = 18, color = '#ffffff' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="9" y="2" width="6" height="12" rx="3" stroke={color} strokeWidth="1.8" />
    <Path d="M5 10V11A7 7 0 0 0 19 11V10" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    <Line x1="12" y1="18" x2="12" y2="22" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    <Line x1="8" y1="22" x2="16" y2="22" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);

export const SendIcon: React.FC<IconProps> = ({ size = 16, color = '#ffffff' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M22 2L11 13M22 2L15 22L11 13M11 13L2 9L22 2"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const SparklesIcon: React.FC<IconProps> = ({ size = 16, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  </Svg>
);

export const BellIcon: React.FC<IconProps> = ({ size = 16, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M18 8A6 6 0 0 0 6 8C6 15 3 17 3 17H21S18 15 18 8M13.73 21A2 2 0 0 1 10.27 21"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const SettingsIcon: React.FC<IconProps> = ({ size = 16, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth="1.8" />
    <Path
      d="M19.4 15A1.65 1.65 0 0 0 19.73 16.82L20.07 17.16A2 2 0 0 1 17.24 20L16.9 19.66A1.65 1.65 0 0 0 15.08 19.33A1.65 1.65 0 0 0 14.18 20.82V21.3A2 2 0 0 1 10.18 21.3V20.82A1.65 1.65 0 0 0 9.28 19.33A1.65 1.65 0 0 0 7.46 19.66L7.12 20A2 2 0 0 1 4.29 17.17L4.63 16.83A1.65 1.65 0 0 0 4.96 15.01A1.65 1.65 0 0 0 3.47 14.11H3A2 2 0 0 1 3 10.11H3.48A1.65 1.65 0 0 0 4.97 9.21A1.65 1.65 0 0 0 4.64 7.39L4.3 7.05A2 2 0 0 1 7.13 4.22L7.47 4.56A1.65 1.65 0 0 0 9.29 4.89A1.65 1.65 0 0 0 10.19 3.4V2.92A2 2 0 0 1 14.19 2.92V3.4A1.65 1.65 0 0 0 15.09 4.89A1.65 1.65 0 0 0 16.91 4.56L17.25 4.22A2 2 0 0 1 20.08 7.05L19.74 7.39A1.65 1.65 0 0 0 19.41 9.21A1.65 1.65 0 0 0 20.9 10.11H21.38A2 2 0 0 1 21.38 14.11H20.9A1.65 1.65 0 0 0 19.4 15Z"
      stroke={color}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const PlusIcon: React.FC<IconProps> = ({ size = 16, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="12" y1="5" x2="12" y2="19" stroke={color} strokeWidth="2" strokeLinecap="round" />
    <Line x1="5" y1="12" x2="19" y2="12" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

export const CameraIcon: React.FC<IconProps> = ({ size = 16, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Circle cx="12" cy="13" r="4" stroke={color} strokeWidth="1.8" />
  </Svg>
);

export const SpeakerIcon: React.FC<IconProps> = ({ size = 14, color = '#38bdf8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M11 5L6 9H2V15H6L11 19V5Z"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M15.54 8.46A5 5 0 0 1 15.54 15.54" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    <Path d="M19.07 4.93A10 10 0 0 1 19.07 19.07" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);

export const SpeakerOffIcon: React.FC<IconProps> = ({ size = 14, color = '#64748b' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M11 5L6 9H2V15H6L11 19V5Z"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Line x1="22" y1="9" x2="16" y2="15" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    <Line x1="16" y1="9" x2="22" y2="15" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);

export const StopSquareIcon: React.FC<IconProps> = ({ size = 13, color = '#fbbf24' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="5" y="5" width="14" height="14" rx="2.5" stroke={color} strokeWidth="2" />
  </Svg>
);

export const ShareIcon: React.FC<IconProps> = ({ size = 13, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M4 12V20A2 2 0 0 0 6 22H18A2 2 0 0 0 20 20V12" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M16 6L12 2L8 6" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="12" y1="2" x2="12" y2="15" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);

export const CopyIcon: React.FC<IconProps> = ({ size = 13, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="9" y="9" width="13" height="13" rx="2" stroke={color} strokeWidth="1.8" />
    <Path d="M5 15H4A2 2 0 0 1 2 13V4A2 2 0 0 1 4 2H13A2 2 0 0 1 15 4V5" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);

export const PaletteIcon: React.FC<IconProps> = ({ size = 15, color = '#e3b26b' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 22C6.48 22 2 17.52 2 12C2 6.48 6.48 2 12 2C17.52 2 22 6.03 22 11C22 14.04 19.76 16 17.2 16H15.1C14.16 16 13.5 16.72 13.5 17.6C13.5 18.02 13.66 18.42 13.94 18.74C14.2 19.04 14.34 19.42 14.34 19.84C14.34 21.03 13.34 22 12 22Z"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Circle cx="7.5" cy="11.5" r="1.2" fill={color} />
    <Circle cx="10.5" cy="7.5" r="1.2" fill={color} />
    <Circle cx="15.5" cy="8.5" r="1.2" fill={color} />
  </Svg>
);

export const BookOpenIcon: React.FC<IconProps> = ({ size = 15, color = '#86b083' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M2 4H9A3 3 0 0 1 12 7V20A2.5 2.5 0 0 0 9.5 17.5H2V4Z" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
    <Path d="M22 4H15A3 3 0 0 0 12 7V20A2.5 2.5 0 0 1 14.5 17.5H22V4Z" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
  </Svg>
);

export const ImageIcon: React.FC<IconProps> = ({ size = 16, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="3" width="18" height="18" rx="2" stroke={color} strokeWidth="1.8" />
    <Circle cx="8.5" cy="8.5" r="1.5" fill={color} />
    <Path d="M21 15L16 10L5 21" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const FileTextIcon: React.FC<IconProps> = ({ size = 16, color = '#94a3b8' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M14 2H6A2 2 0 0 0 4 4V20A2 2 0 0 0 6 22H18A2 2 0 0 0 20 20V8L14 2Z"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M14 2V8H20" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="8" y1="13" x2="16" y2="13" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    <Line x1="8" y1="17" x2="13" y2="17" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);

