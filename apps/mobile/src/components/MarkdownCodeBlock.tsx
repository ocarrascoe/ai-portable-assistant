import React, { useState } from 'react';
import { ScrollView, Share, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CopyIcon, ShareIcon } from './icons';
import { createMdStyles } from './MarkdownRendererStyles';
import { useThemedStyles } from '../theme/useAppTheme';

interface Props {
  code: string;
  lang?: string;
}

export const MarkdownCodeBlock: React.FC<Props> = ({ code, lang }) => {
  const { styles, appTheme } = useThemedStyles(createMdStyles);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!code) return;
    await Clipboard.setStringAsync(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleShare = async () => {
    if (!code) return;
    try {
      await Share.share({
        message: code,
        title: lang ? `Codigo (${lang})` : 'Bloque de codigo',
      });
    } catch {}
  };

  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <View style={styles.codeLangBadge}>
          <Text style={styles.codeLangText}>{lang ? lang.toUpperCase() : 'CODIGO'}</Text>
        </View>
        <View style={styles.codeActions}>
          <TouchableOpacity
            onPress={handleShare}
            hitSlop={8}
            style={styles.codeActionBtn}
            accessibilityRole="button"
            accessibilityLabel="Compartir bloque de codigo"
          >
            <ShareIcon size={12} color={appTheme.colors.textSecondary} />
            <Text style={styles.codeActionText}>Compartir</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleCopy}
            hitSlop={8}
            style={[styles.codeActionBtn, copied && styles.codeActionBtnActive]}
            accessibilityRole="button"
            accessibilityLabel="Copiar bloque de codigo"
          >
            <CopyIcon size={12} color={copied ? appTheme.colors.accentPrimary : appTheme.colors.textSecondary} />
            <Text style={[styles.codeActionText, copied && styles.codeActionTextActive]}>
              {copied ? 'Copiado' : 'Copiar'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text style={styles.codeBlockText} selectable>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
};
