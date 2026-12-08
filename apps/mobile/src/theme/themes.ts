export type ThemeId = 'bosque' | 'invernadero' | 'atardecer' | 'cosmos';
export type ThemePreference = ThemeId | 'auto';
export type ParticleMode = 'fireflies' | 'sunmotes' | 'embers' | 'stars';

export interface PlanetThemeColors {
  coreBg: string;
  coreInnerBg: string;
  ringColor: string;
  activeColor: string;
  thinkingColor: string;
  listeningColor: string;
  speakingColor: string;
  waitingColor: string;
  errorColor: string;
  orbHeadBg: string;
  actionPillBg: string;
  badgeTextColor: string;
}

export interface AppTheme {
  id: ThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  particleMode: ParticleMode;
  particleColors: string[];
  wallpaperOpacity: number;
  scrimColor: string;
  orbitPrimary: string;
  orbitSecondary: string;
  colors: {
    bgCanvas: string;
    bgModal: string;
    bgSheet: string;
    bgCard: string;
    bgElevated: string;
    bgPill: string;
    backdrop: string;
    borderSubtle: string;
    borderStrong: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    accentPrimary: string;
    accentPrimarySoft: string;
    accentPrimaryBorder: string;
    accentWarm: string;
    accentWarmSoft: string;
    accentWarmBorder: string;
    accentSecondary: string;
    accentSecondarySoft: string;
    accentSecondaryBorder: string;
    danger: string;
    dangerBg: string;
    dangerBorder: string;
    activeChipBg: string;
    activeChipBorder: string;
    activeChipText: string;
  };
  planet: PlanetThemeColors;
}

export const THEMES: Record<ThemeId, AppTheme> = {
  bosque: {
    id: 'bosque',
    name: 'Bosque',
    subtitle: 'Verde oscuro',
    isDark: true,
    particleMode: 'fireflies',
    particleColors: ['#E6BA6E', '#A8C686', '#F3D89B'],
    wallpaperOpacity: 0.62,
    scrimColor: 'rgba(15, 19, 14, 0.36)',
    orbitPrimary: 'rgba(227, 178, 107, 0.30)',
    orbitSecondary: 'rgba(139, 179, 135, 0.16)',
    colors: {
      bgCanvas: '#131712',
      bgModal: '#161B14',
      bgSheet: 'rgba(22, 26, 20, 0.94)',
      bgCard: 'rgba(32, 38, 29, 0.90)',
      bgElevated: '#2B3327',
      bgPill: 'rgba(24, 29, 22, 0.92)',
      backdrop: 'rgba(10, 13, 9, 0.78)',
      borderSubtle: 'rgba(224, 209, 180, 0.14)',
      borderStrong: 'rgba(224, 209, 180, 0.28)',
      textPrimary: '#F3ECE0',
      textSecondary: '#C4BEA9',
      textMuted: '#8F8A77',
      accentPrimary: '#86B083',
      accentPrimarySoft: 'rgba(134, 176, 131, 0.16)',
      accentPrimaryBorder: 'rgba(134, 176, 131, 0.38)',
      accentWarm: '#E3B26B',
      accentWarmSoft: 'rgba(227, 178, 107, 0.18)',
      accentWarmBorder: 'rgba(227, 178, 107, 0.42)',
      accentSecondary: '#D68961',
      accentSecondarySoft: 'rgba(214, 137, 97, 0.16)',
      accentSecondaryBorder: 'rgba(214, 137, 97, 0.38)',
      danger: '#E57C73',
      dangerBg: 'rgba(229, 124, 115, 0.16)',
      dangerBorder: 'rgba(229, 124, 115, 0.36)',
      activeChipBg: '#4D6B4A',
      activeChipBorder: '#86B083',
      activeChipText: '#F8F4EC',
    },
    planet: {
      coreBg: '#1B2219',
      coreInnerBg: 'rgba(124, 163, 130, 0.08)',
      ringColor: '#759B7B',
      activeColor: '#FFD166',
      thinkingColor: '#C084FC',
      listeningColor: '#38BDF8',
      speakingColor: '#2EE6A6',
      waitingColor: '#60A5FA',
      errorColor: '#F87171',
      orbHeadBg: '#181E17',
      actionPillBg: 'rgba(22, 26, 20, 0.92)',
      badgeTextColor: '#131712',
    },
  },
  invernadero: {
    id: 'invernadero',
    name: 'Pizarra',
    subtitle: 'Gris azulado suave',
    isDark: true,
    particleMode: 'sunmotes',
    particleColors: ['#9AB3C4', '#C4CCD4', '#7C98A8'],
    wallpaperOpacity: 0.56,
    scrimColor: 'rgba(28, 34, 41, 0.34)',
    orbitPrimary: 'rgba(138, 174, 196, 0.28)',
    orbitSecondary: 'rgba(196, 204, 212, 0.14)',
    colors: {
      bgCanvas: '#1C2229',
      bgModal: '#202730',
      bgSheet: 'rgba(32, 39, 48, 0.95)',
      bgCard: 'rgba(42, 51, 62, 0.90)',
      bgElevated: '#333E4B',
      bgPill: 'rgba(34, 42, 51, 0.93)',
      backdrop: 'rgba(14, 18, 22, 0.76)',
      borderSubtle: 'rgba(214, 224, 234, 0.14)',
      borderStrong: 'rgba(214, 224, 234, 0.26)',
      textPrimary: '#EAEFF4',
      textSecondary: '#B9C4CF',
      textMuted: '#8391A0',
      accentPrimary: '#86ACC2',
      accentPrimarySoft: 'rgba(134, 172, 194, 0.16)',
      accentPrimaryBorder: 'rgba(134, 172, 194, 0.36)',
      accentWarm: '#D6B484',
      accentWarmSoft: 'rgba(214, 180, 132, 0.16)',
      accentWarmBorder: 'rgba(214, 180, 132, 0.38)',
      accentSecondary: '#86B8B0',
      accentSecondarySoft: 'rgba(134, 184, 176, 0.16)',
      accentSecondaryBorder: 'rgba(134, 184, 176, 0.36)',
      danger: '#E07D79',
      dangerBg: 'rgba(224, 125, 121, 0.16)',
      dangerBorder: 'rgba(224, 125, 121, 0.36)',
      activeChipBg: '#466173',
      activeChipBorder: '#86ACC2',
      activeChipText: '#F4F7FA',
    },
    planet: {
      coreBg: '#232B34',
      coreInnerBg: 'rgba(134, 172, 194, 0.08)',
      ringColor: '#7FA5BA',
      activeColor: '#E8B86D',
      thinkingColor: '#B794F4',
      listeningColor: '#63B3ED',
      speakingColor: '#48BB99',
      waitingColor: '#7AA2F7',
      errorColor: '#EC7A76',
      orbHeadBg: '#1F262E',
      actionPillBg: 'rgba(32, 39, 48, 0.93)',
      badgeTextColor: '#161C22',
    },
  },
  atardecer: {
    id: 'atardecer',
    name: 'Atardecer',
    subtitle: 'Calido oscuro',
    isDark: true,
    particleMode: 'embers',
    particleColors: ['#F0B065', '#DF7D59', '#F6CF92'],
    wallpaperOpacity: 0.66,
    scrimColor: 'rgba(24, 15, 16, 0.34)',
    orbitPrimary: 'rgba(240, 176, 101, 0.30)',
    orbitSecondary: 'rgba(223, 125, 89, 0.18)',
    colors: {
      bgCanvas: '#1A1213',
      bgModal: '#1E1515',
      bgSheet: 'rgba(30, 21, 21, 0.94)',
      bgCard: 'rgba(42, 29, 28, 0.90)',
      bgElevated: '#362423',
      bgPill: 'rgba(33, 22, 22, 0.92)',
      backdrop: 'rgba(14, 9, 10, 0.78)',
      borderSubtle: 'rgba(244, 198, 164, 0.14)',
      borderStrong: 'rgba(244, 198, 164, 0.28)',
      textPrimary: '#F7EDE4',
      textSecondary: '#CFB7A9',
      textMuted: '#998074',
      accentPrimary: '#E08A5E',
      accentPrimarySoft: 'rgba(224, 138, 94, 0.16)',
      accentPrimaryBorder: 'rgba(224, 138, 94, 0.38)',
      accentWarm: '#F0B66B',
      accentWarmSoft: 'rgba(240, 182, 107, 0.18)',
      accentWarmBorder: 'rgba(240, 182, 107, 0.42)',
      accentSecondary: '#8CA887',
      accentSecondarySoft: 'rgba(140, 168, 135, 0.16)',
      accentSecondaryBorder: 'rgba(140, 168, 135, 0.36)',
      danger: '#EF7B7B',
      dangerBg: 'rgba(239, 123, 123, 0.16)',
      dangerBorder: 'rgba(239, 123, 123, 0.36)',
      activeChipBg: '#A65437',
      activeChipBorder: '#E08A5E',
      activeChipText: '#FFF8F3',
    },
    planet: {
      coreBg: '#271A1B',
      coreInnerBg: 'rgba(184, 163, 152, 0.08)',
      ringColor: '#B8A398',
      activeColor: '#FFD166',
      thinkingColor: '#C084FC',
      listeningColor: '#38BDF8',
      speakingColor: '#34D399',
      waitingColor: '#60A5FA',
      errorColor: '#EF4444',
      orbHeadBg: '#241718',
      actionPillBg: 'rgba(30, 21, 21, 0.92)',
      badgeTextColor: '#1A1213',
    },
  },
  cosmos: {
    id: 'cosmos',
    name: 'Cosmos',
    subtitle: 'Noche azul',
    isDark: true,
    particleMode: 'stars',
    particleColors: ['#93C5FD', '#E2E8F0', '#5EEAD4'],
    wallpaperOpacity: 0.65,
    scrimColor: 'rgba(8, 10, 16, 0.32)',
    orbitPrimary: 'rgba(56, 189, 248, 0.22)',
    orbitSecondary: 'rgba(148, 163, 184, 0.10)',
    colors: {
      bgCanvas: '#090a0f',
      bgModal: '#0c0e15',
      bgSheet: 'rgba(13, 15, 21, 0.94)',
      bgCard: 'rgba(18, 22, 34, 0.92)',
      bgElevated: '#171c2b',
      bgPill: 'rgba(13, 15, 21, 0.92)',
      backdrop: 'rgba(4, 6, 12, 0.78)',
      borderSubtle: 'rgba(255, 255, 255, 0.09)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      textPrimary: '#f8fafc',
      textSecondary: '#94a3b8',
      textMuted: '#64748b',
      accentPrimary: '#38bdf8',
      accentPrimarySoft: 'rgba(56, 189, 248, 0.14)',
      accentPrimaryBorder: 'rgba(56, 189, 248, 0.35)',
      accentWarm: '#f59e0b',
      accentWarmSoft: 'rgba(245, 158, 11, 0.16)',
      accentWarmBorder: 'rgba(245, 158, 11, 0.38)',
      accentSecondary: '#10b981',
      accentSecondarySoft: 'rgba(16, 185, 129, 0.14)',
      accentSecondaryBorder: 'rgba(16, 185, 129, 0.35)',
      danger: '#f87171',
      dangerBg: 'rgba(239, 68, 68, 0.16)',
      dangerBorder: 'rgba(239, 68, 68, 0.34)',
      activeChipBg: '#1d4ed8',
      activeChipBorder: '#3b82f6',
      activeChipText: '#ffffff',
    },
    planet: {
      coreBg: '#0f172a',
      coreInnerBg: 'rgba(91, 141, 239, 0.06)',
      ringColor: '#5B8DEF',
      activeColor: '#FBBF24',
      thinkingColor: '#C084FC',
      listeningColor: '#22D3EE',
      speakingColor: '#34D399',
      waitingColor: '#F472B6',
      errorColor: '#F87171',
      orbHeadBg: '#0a0d14',
      actionPillBg: 'rgba(9, 12, 18, 0.92)',
      badgeTextColor: '#042f2e',
    },
  },
};

export const THEME_LIST: AppTheme[] = [
  THEMES.bosque,
  THEMES.invernadero,
  THEMES.atardecer,
  THEMES.cosmos,
];

export const DEFAULT_THEME_ID: ThemeId = 'bosque';

export function resolveTheme(id?: string | null): AppTheme {
  if (id && id in THEMES) {
    return THEMES[id as ThemeId];
  }
  return THEMES[DEFAULT_THEME_ID];
}
