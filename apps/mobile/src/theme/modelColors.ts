import { AppTheme } from './themes';
import { normalizeModelTier } from '../components/galaxy/galaxyTypes';

export interface ThemedModelVisual {
  color: string;
  softBg: string;
  borderColor: string;
}

const COSMOS_PALETTE: Record<string, ThemedModelVisual> = {
  helium: { color: '#22d3ee', softBg: 'rgba(34, 211, 238, 0.16)', borderColor: 'rgba(34, 211, 238, 0.40)' },
  hydrogen: { color: '#38bdf8', softBg: 'rgba(56, 189, 248, 0.16)', borderColor: 'rgba(56, 189, 248, 0.40)' },
  neon: { color: '#2dd4bf', softBg: 'rgba(45, 212, 191, 0.16)', borderColor: 'rgba(45, 212, 191, 0.40)' },
  carbon: { color: '#818cf8', softBg: 'rgba(129, 140, 248, 0.16)', borderColor: 'rgba(129, 140, 248, 0.40)' },
  orchestrator: { color: '#c084fc', softBg: 'rgba(192, 132, 252, 0.16)', borderColor: 'rgba(192, 132, 252, 0.40)' },
  argon: { color: '#c084fc', softBg: 'rgba(192, 132, 252, 0.16)', borderColor: 'rgba(192, 132, 252, 0.40)' },
  sonnet: { color: '#fb923c', softBg: 'rgba(251, 146, 60, 0.16)', borderColor: 'rgba(251, 146, 60, 0.40)' },
  opus: { color: '#f43f5e', softBg: 'rgba(244, 63, 94, 0.16)', borderColor: 'rgba(244, 63, 94, 0.40)' },
  flash: { color: '#94a3b8', softBg: 'rgba(148, 163, 184, 0.14)', borderColor: 'rgba(148, 163, 184, 0.34)' },
};

export function getThemedModelVisual(modelId: string, theme: AppTheme): ThemedModelVisual {
  const tier = normalizeModelTier(modelId);
  if (theme.id === 'cosmos') {
    return COSMOS_PALETTE[tier] || COSMOS_PALETTE.hydrogen;
  }

  switch (tier) {
    case 'helium':
    case 'hydrogen':
      return {
        color: theme.colors.accentPrimary,
        softBg: theme.colors.accentPrimarySoft,
        borderColor: theme.colors.accentPrimaryBorder,
      };
    case 'neon':
    case 'carbon':
      return {
        color: theme.colors.accentSecondary,
        softBg: theme.colors.accentSecondarySoft,
        borderColor: theme.colors.accentSecondaryBorder,
      };
    case 'argon':
    case 'sonnet':
      return {
        color: theme.colors.accentWarm,
        softBg: theme.colors.accentWarmSoft,
        borderColor: theme.colors.accentWarmBorder,
      };
    case 'opus':
      return {
        color: theme.colors.danger,
        softBg: theme.colors.dangerBg,
        borderColor: theme.colors.dangerBorder,
      };
    case 'orchestrator':
      return {
        color: theme.colors.accentWarm,
        softBg: theme.colors.accentWarmSoft,
        borderColor: theme.colors.accentWarmBorder,
      };
    case 'flash':
    default:
      return {
        color: theme.colors.textSecondary,
        softBg: theme.colors.bgElevated,
        borderColor: theme.colors.borderStrong,
      };
  }
}
