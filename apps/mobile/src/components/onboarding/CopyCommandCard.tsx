import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { AppTheme } from '../../theme/themes';

interface CopyCommandCardProps {
  theme: AppTheme;
  label: string;
  value: string;
  helper?: string;
}

export const CopyCommandCard: React.FC<CopyCommandCardProps> = ({
  theme,
  label,
  value,
  helper,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await Clipboard.setStringAsync(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.bgCard,
          borderColor: theme.colors.borderSubtle,
        },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.label, { color: theme.colors.textSecondary }]} numberOfLines={1}>
          {label}
        </Text>
        <Pressable
          onPress={() => void handleCopy()}
          accessibilityRole="button"
          accessibilityLabel={`Copiar ${label}`}
          style={[
            styles.copyBtn,
            {
              backgroundColor: copied
                ? theme.colors.activeChipBg
                : theme.colors.accentPrimarySoft,
              borderColor: copied
                ? theme.colors.activeChipBorder
                : theme.colors.accentPrimaryBorder,
            },
          ]}
        >
          <Text
            style={[
              styles.copyText,
              { color: copied ? theme.colors.activeChipText : theme.colors.accentPrimary },
            ]}
          >
            {copied ? 'Copiado' : 'Copiar'}
          </Text>
        </Pressable>
      </View>
      <Text
        selectable
        style={[
          styles.code,
          {
            backgroundColor: theme.colors.bgElevated,
            borderColor: theme.colors.borderSubtle,
            color: theme.colors.textPrimary,
          },
        ]}
      >
        {value}
      </Text>
      {helper ? (
        <Text style={[styles.helper, { color: theme.colors.textMuted }]}>{helper}</Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
  },
  copyBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  copyText: {
    fontSize: 12,
    fontWeight: '700',
  },
  code: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
    lineHeight: 17,
  },
  helper: {
    fontSize: 11.5,
    lineHeight: 16,
  },
});
