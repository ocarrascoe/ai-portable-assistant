import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ArtifactDetail, ArtifactSummary, AipaBrokerClient } from '../../api/aipaClient';
import { AppTheme } from '../../theme/themes';
import { useThemedStyles } from '../../theme/useAppTheme';
import { ChevronLeftIcon } from '../icons';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { ModalCloseButton } from '../ui/ModalCloseButton';

interface Props {
  visible: boolean;
  sessionId: string | null;
  client: AipaBrokerClient | null;
  onClose: () => void;
}

export const AgentArtifactsModal: React.FC<Props> = ({
  visible,
  sessionId,
  client,
  onClose,
}) => {
  const insets = useSafeAreaInsets();
  const { styles, appTheme } = useThemedStyles(createStyles);
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [selected, setSelected] = useState<ArtifactDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !sessionId || !client) return;
    setSelected(null);
    setErrorMsg(null);
    setLoading(true);
    client
      .listArtifacts(sessionId)
      .then((res) => setArtifacts(res))
      .catch((err: unknown) => {
        setArtifacts([]);
        setErrorMsg(err instanceof Error ? err.message : 'No se pudieron cargar los documentos.');
      })
      .finally(() => setLoading(false));
  }, [visible, sessionId, client]);

  const handleOpenArtifact = async (name: string) => {
    if (!sessionId || !client) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const detail = await client.readArtifact(sessionId, name);
      setSelected(detail);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error leyendo el documento.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        style={[
          styles.safe,
          { paddingTop: Platform.OS === 'android' ? insets.top : 10, paddingBottom: insets.bottom },
        ]}
      >
        <View style={styles.header}>
          {selected ? (
            <TouchableOpacity
              onPress={() => setSelected(null)}
              style={styles.backBtn}
              accessibilityRole="button"
              accessibilityLabel="Volver a lista de documentos"
            >
              <ChevronLeftIcon size={16} color={appTheme.colors.accentPrimary} />
              <Text style={styles.backText}>Lista</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 64 }} />
          )}

          <Text style={styles.title} numberOfLines={1}>
            {selected ? selected.name : 'Planes y Reportes'}
          </Text>
          <ModalCloseButton onPress={onClose} label="Cerrar documentos" />
        </View>

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={appTheme.colors.accentPrimary} />
            <Text style={styles.hint}>Cargando...</Text>
          </View>
        ) : selected ? (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.docWrap}>
            <Text style={styles.meta}>
              {selected.title} · {Math.round((selected.size_bytes / 1024) * 10) / 10} KB
            </Text>
            <MarkdownRenderer content={selected.content} />
          </ScrollView>
        ) : artifacts.length === 0 ? (
          <View style={styles.center}>
            <Text style={styles.hint}>Esta sesion no tiene planes ni reportes guardados.</Text>
          </View>
        ) : (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.listWrap}>
            {artifacts.map((art) => (
              <TouchableOpacity
                key={art.name}
                style={styles.card}
                activeOpacity={0.75}
                onPress={() => void handleOpenArtifact(art.name)}
              >
                <Text style={styles.cardTitle}>{art.title || art.name}</Text>
                <Text style={styles.cardMeta}>
                  {art.name} · {Math.round((art.size_bytes / 1024) * 10) / 10} KB
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
};

const createStyles = (t: AppTheme) => ({
  safe: { flex: 1, backgroundColor: t.colors.bgModal },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: t.colors.bgSheet,
    borderBottomWidth: 1,
    borderBottomColor: t.colors.borderSubtle,
  },
  backBtn: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: t.colors.accentPrimarySoft,
    minHeight: 40,
  },
  backText: { color: t.colors.accentPrimary, fontSize: 13, fontWeight: '600' as const },
  title: {
    flex: 1,
    color: t.colors.textPrimary,
    fontSize: 15,
    fontWeight: '700' as const,
    textAlign: 'center' as const,
    marginHorizontal: 8,
  },
  center: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: 32 },
  hint: { color: t.colors.textSecondary, fontSize: 14, textAlign: 'center' as const, marginTop: 12 },
  errorBox: {
    margin: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: t.colors.dangerBg,
    borderWidth: 1,
    borderColor: t.colors.dangerBorder,
  },
  errorText: { color: t.colors.danger, fontSize: 13 },
  scroll: { flex: 1 },
  listWrap: { padding: 16, gap: 10 },
  card: {
    backgroundColor: t.colors.bgCard,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
  },
  cardTitle: { color: t.colors.textPrimary, fontSize: 15, fontWeight: '600' as const, marginBottom: 4 },
  cardMeta: { color: t.colors.textSecondary, fontSize: 12 },
  docWrap: { padding: 16, paddingBottom: 40 },
  meta: { color: t.colors.textMuted, fontSize: 12, marginBottom: 12 },
});
