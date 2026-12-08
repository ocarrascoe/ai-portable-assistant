import { useMemo } from 'react';
import { ImageStyle, StyleSheet, TextStyle, ViewStyle } from 'react-native';
import { useProfileStore } from '../store/useProfileStore';
import { AppTheme, resolveTheme, ThemeId } from './themes';

type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };
const styleCacheByFactory = new WeakMap<Function, Partial<Record<ThemeId, unknown>>>();

export function useAppTheme(): AppTheme {
  const activeThemeId = useProfileStore((s) => s.themeId);
  return resolveTheme(activeThemeId);
}

export function useThemedStyles<T extends NamedStyles<T>>(
  factory: (appTheme: AppTheme) => T,
): { styles: T; appTheme: AppTheme } {
  const appTheme = useAppTheme();
  const styles = useMemo(() => {
    let byTheme = styleCacheByFactory.get(factory);
    if (!byTheme) {
      byTheme = {};
      styleCacheByFactory.set(factory, byTheme);
    }
    const cached = byTheme[appTheme.id];
    if (cached) return cached as T;
    const created = StyleSheet.create(factory(appTheme));
    byTheme[appTheme.id] = created;
    return created;
  }, [appTheme, factory]);
  return { styles, appTheme };
}
