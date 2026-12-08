import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTheme } from '../theme/themes';
import { useThemedStyles } from '../theme/useAppTheme';
import { CloseIcon } from './icons';

export interface UnreadConversationItem {
  id: string;
  title: string;
  workspace: string;
  summary: string;
  stepCount: number;
  completedAt: number;
}

interface Props {
  items: UnreadConversationItem[];
  onOpen: (item: UnreadConversationItem) => void;
  onDismiss: (id: string) => void;
}

const createGloboStyles = (t: AppTheme) => ({
  container: { position: 'absolute' as const, left: 16, right: 16, zIndex: 900, alignItems: 'center' as const },
  globoCard: {
    width: '100%' as const, maxWidth: 380, overflow: 'hidden' as const, backgroundColor: t.colors.bgSheet,
    borderWidth: 1, borderColor: t.colors.accentPrimaryBorder, borderRadius: 18,
    paddingVertical: 11, paddingHorizontal: 14, shadowColor: t.colors.accentPrimary,
    shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.25, shadowRadius: 10, elevation: 8,
  },
  headerRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginBottom: 4 },
  beaconDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: t.colors.accentPrimary },
  workspaceTag: { color: t.colors.accentPrimary, fontSize: 9.5, fontWeight: '800' as const, letterSpacing: 0.7, flex: 1 },
  moreBadge: { backgroundColor: t.colors.accentWarmSoft, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 },
  moreBadgeText: { color: t.colors.accentWarm, fontSize: 9, fontWeight: '800' as const },
  dismissBtn: { width: 22, height: 22, borderRadius: 11, backgroundColor: t.colors.bgElevated, alignItems: 'center' as const, justifyContent: 'center' as const },
  titleText: { color: t.colors.textPrimary, fontSize: 13, fontWeight: '700' as const, marginBottom: 2 },
  summarySnippet: { color: t.colors.textSecondary, fontSize: 11.5, lineHeight: 16 },
  footerAction: { marginTop: 6, paddingTop: 5, borderTopWidth: 1, borderTopColor: t.colors.borderSubtle },
  actionHint: { color: t.colors.accentWarm, fontSize: 11, fontWeight: '600' as const },
});

export const UnreadGloboStack: React.FC<Props> = ({ items, onOpen, onDismiss }) => {
  const insets = useSafeAreaInsets();
  const { styles, appTheme } = useThemedStyles(createGloboStyles);

  if (items.length === 0) return null;

  const topItem = items[0];
  const remainingCount = items.length - 1;
  const bottomOffset = Math.max(insets.bottom, 10) + 126;

  return (
    <View style={[styles.container, { bottom: bottomOffset }]} pointerEvents="box-none">
      <TouchableOpacity
        style={styles.globoCard}
        onPress={() => onOpen(topItem)}
        activeOpacity={0.82}
        accessibilityRole="button"
        accessibilityLabel={`Respuesta lista en ${topItem.workspace}: ${topItem.title}. Toca para abrir.`}
      >
        <View style={styles.headerRow}>
          <View style={styles.beaconDot} />
          <Text style={styles.workspaceTag} numberOfLines={1}>
            {topItem.workspace.toUpperCase()} · RESPUESTA LISTA
          </Text>
          {remainingCount > 0 ? (
            <View style={styles.moreBadge}><Text style={styles.moreBadgeText}>+{remainingCount}</Text></View>
          ) : null}
          <TouchableOpacity
            style={styles.dismissBtn}
            onPress={(e) => { e.stopPropagation(); onDismiss(topItem.id); }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel="Descartar notificacion"
          >
            <CloseIcon size={10} color={appTheme.colors.textSecondary} />
          </TouchableOpacity>
        </View>
        <Text style={styles.titleText} numberOfLines={1}>{topItem.title}</Text>
        <Text style={styles.summarySnippet} numberOfLines={2}>{topItem.summary.replace(/^[•\s\n*]+/, '')}</Text>
        <View style={styles.footerAction}><Text style={styles.actionHint}>Toca para leer conversacion ›</Text></View>
      </TouchableOpacity>
    </View>
  );
};
