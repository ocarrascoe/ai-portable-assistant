import { describe, expect, it } from 'vitest';
import { THEME_LIST, THEMES } from '../src/theme/themes';

describe('theme registry and semantic state separation', () => {
  it('keeps simple theme names and separates Pizarra slate-blue from Bosque dark green', () => {
    const slateTheme = THEMES.invernadero;
    const forestTheme = THEMES.bosque;

    expect(THEME_LIST.map((t) => t.name)).toEqual(['Bosque', 'Pizarra', 'Atardecer', 'Cosmos']);
    expect(slateTheme.isDark).toBe(true);
    expect(slateTheme.colors.bgCanvas).not.toBe(forestTheme.colors.bgCanvas);
    expect(slateTheme.colors.accentPrimary).not.toBe(forestTheme.colors.accentPrimary);
    expect(slateTheme.planet.ringColor).not.toBe(forestTheme.planet.ringColor);
  });

  it('keeps distinct planet state colors inside every theme', () => {
    for (const theme of THEME_LIST) {
      const stateColors = [
        theme.planet.ringColor,
        theme.planet.activeColor,
        theme.planet.thinkingColor,
        theme.planet.listeningColor,
        theme.planet.speakingColor,
        theme.planet.waitingColor,
        theme.planet.errorColor,
      ].map((c) => c.toLowerCase());
      expect(new Set(stateColors).size).toBe(stateColors.length);
    }
  });
});
