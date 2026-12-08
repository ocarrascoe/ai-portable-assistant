import { type ImageSourcePropType } from 'react-native';
import { type ThemeId } from './themes';

/** Static wallpaper assets per visual theme (kept separate from themes.ts for Node Vitest compatibility). */
export const THEME_WALLPAPERS: Record<ThemeId, ImageSourcePropType> = {
  bosque: require('../../assets/themes/bosque_bg.jpg'),
  invernadero: require('../../assets/themes/invernadero_bg.jpg'),
  atardecer: require('../../assets/themes/atardecer_bg.jpg'),
  cosmos: require('../../assets/themes/cosmos_bg.jpg'),
};
