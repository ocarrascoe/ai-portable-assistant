export type BatterySaverMode = 'auto' | 'always' | 'off';
export type AnimationTier = 'full' | 'reduced' | 'paused';

export interface AnimationBudgetInput {
  mode: BatterySaverMode;
  isAppActive: boolean;
  hasActiveAgents: boolean;
  faceState?: string;
}

export interface AnimationBudget {
  tier: AnimationTier;
  particleCount: number;
  animateParticles: boolean;
  animateHalos: boolean;
  animateOrbital: boolean;
  animateAmbientFloat: boolean;
}

export function computeAnimationBudget({
  mode,
  isAppActive,
  hasActiveAgents,
  faceState = 'IDLE',
}: AnimationBudgetInput): AnimationBudget {
  if (!isAppActive) {
    return {
      tier: 'paused',
      particleCount: 0,
      animateParticles: false,
      animateHalos: false,
      animateOrbital: false,
      animateAmbientFloat: false,
    };
  }

  const isBusy = hasActiveAgents || (faceState !== 'IDLE' && faceState !== 'ERROR');
  if (mode === 'off' || (mode === 'auto' && isBusy)) {
    return {
      tier: 'full',
      particleCount: 10,
      animateParticles: true,
      animateHalos: true,
      animateOrbital: true,
      animateAmbientFloat: true,
    };
  }

  return {
    tier: 'reduced',
    particleCount: 3,
    animateParticles: false,
    animateHalos: false,
    animateOrbital: false,
    animateAmbientFloat: false,
  };
}
