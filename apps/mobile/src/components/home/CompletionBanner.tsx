import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useThemedStyles } from '../../theme/useAppTheme';
import { AntigravityIcon } from '../icons';

interface Props {
  banner: { visible: boolean; title: string; workspace: string; conversationId: string; summary?: string } | null;
  onPress: () => void;
}

export const CompletionBanner: React.FC<Props> = ({ banner, onPress }) => {
  const { styles, appTheme } = useThemedStyles((t) => ({
    banner: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      backgroundColor: t.colors.bgSheet, marginHorizontal: 16, marginTop: 4, marginBottom: 8,
      paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1,
      borderColor: t.colors.accentPrimaryBorder, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, elevation: 4,
    },
    left: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
    iconBox: { width: 34, height: 34, borderRadius: 17, backgroundColor: t.colors.accentPrimarySoft, alignItems: 'center', justifyContent: 'center' },
    title: { color: t.colors.accentPrimary, fontSize: 13, fontWeight: '700' },
    text: { color: t.colors.textSecondary, fontSize: 12, lineHeight: 16, marginTop: 2 },
    btn: { backgroundColor: t.colors.accentPrimary, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, marginLeft: 8 },
    btnText: { color: t.planet.badgeTextColor, fontSize: 12, fontWeight: '700' },
  }));

  if (!banner?.visible) return null;
  return (
    <TouchableOpacity style={styles.banner} activeOpacity={0.9} onPress={onPress}>
      <View style={styles.left}>
        <View style={styles.iconBox}><AntigravityIcon size={20} color={appTheme.colors.accentPrimary} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>{banner.title}</Text>
          <Text style={styles.text} numberOfLines={2}>
            {banner.summary || `${banner.title} • ${banner.workspace}`}
          </Text>
        </View>
      </View>
      <View style={styles.btn}><Text style={styles.btnText}>Ver</Text></View>
    </TouchableOpacity>
  );
};
