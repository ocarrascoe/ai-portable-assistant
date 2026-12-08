import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { AgentSession, AipaBrokerClient } from '../../api/aipaClient';
import { useAppTheme } from '../../theme/useAppTheme';

interface Props {
  visible: boolean;
  session: AgentSession | null;
  client: AipaBrokerClient | null;
  isPinned: boolean;
  isAnchor: boolean;
  onTogglePin: (sessionId: string) => void;
  onSetAnchor: (sessionId: string | null) => void;
  onClose: () => void;
  onUpdated: (notice: string, openSessionId?: string) => void;
}

export const SessionActionsModal: React.FC<Props> = ({
  visible,
  session,
  client,
  isPinned,
  isAnchor,
  onTogglePin,
  onSetAnchor,
  onClose,
  onUpdated,
}) => {
  const appTheme = useAppTheme();
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState('');

  useEffect(() => {
    if (visible && session) {
      setTitleDraft(session.title);
      setRenaming(false);
      setErrorText('');
    }
  }, [visible, session]);

  if (!session) return null;

  const shortWs = session.workspace.replace(/\/+$/, '').split('/').filter(Boolean).pop() || session.workspace;

  const patchAnnotation = async (
    patch: { title?: string; pinned?: boolean; archived?: boolean },
    notice: string,
  ) => {
    if (!client) {
      setErrorText('Sin conexion con el broker.');
      return;
    }
    setBusy(true);
    setErrorText('');
    try {
      await client.updateSessionAnnotations(session.id, patch);
      onClose();
      onUpdated(notice);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'No se pudo actualizar la sesion.');
    } finally {
      setBusy(false);
    }
  };

  const handleFork = async () => {
    if (!client) return;
    setBusy(true);
    setErrorText('');
    try {
      const res = await client.forkSession(session.id, `${session.title} (Fork)`);
      onClose();
      onUpdated('Conversacion bifurcada.', res.new_session_id);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'No se pudo bifurcar la conversacion.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[s.backdrop, { backgroundColor: appTheme.colors.backdrop }]}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View
          style={[
            s.sheet,
            { backgroundColor: appTheme.colors.bgSheet, borderColor: appTheme.colors.borderStrong },
          ]}
        >
          <Text style={[s.title, { color: appTheme.colors.textPrimary }]} numberOfLines={2}>
            {session.title}
          </Text>
          <Text style={[s.subtitle, { color: appTheme.colors.textSecondary }]} numberOfLines={1}>
            {session.provider} · {shortWs}
          </Text>

          {errorText ? (
            <Text style={[s.errText, { color: appTheme.colors.danger }]}>{errorText}</Text>
          ) : null}

          {renaming ? (
            <View style={s.renameBox}>
              <TextInput
                value={titleDraft}
                onChangeText={setTitleDraft}
                placeholder="Nuevo titulo de sesion"
                placeholderTextColor={appTheme.colors.textMuted}
                autoFocus
                style={[
                  s.input,
                  {
                    backgroundColor: appTheme.colors.bgCanvas,
                    borderColor: appTheme.colors.borderStrong,
                    color: appTheme.colors.textPrimary,
                  },
                ]}
              />
              <View style={s.renameRow}>
                <Pressable
                  onPress={() => setRenaming(false)}
                  style={[
                    s.ghostBtn,
                    { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderSubtle },
                  ]}
                >
                  <Text style={[s.ghostText, { color: appTheme.colors.textSecondary }]}>Cancelar</Text>
                </Pressable>
                <Pressable
                  disabled={busy || !titleDraft.trim()}
                  onPress={() => void patchAnnotation({ title: titleDraft.trim() }, 'Titulo actualizado.')}
                  style={[
                    s.saveBtn,
                    {
                      backgroundColor: appTheme.colors.accentPrimary,
                      opacity: busy || !titleDraft.trim() ? 0.5 : 1,
                    },
                  ]}
                >
                  <Text style={[s.saveText, { color: appTheme.planet.badgeTextColor }]}>Guardar</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={s.actions}>
              <Pressable
                disabled={busy}
                onPress={() => setRenaming(true)}
                style={[
                  s.actionBtn,
                  { backgroundColor: appTheme.colors.bgElevated, borderColor: appTheme.colors.borderSubtle },
                ]}
              >
                <Text style={[s.actionText, { color: appTheme.colors.textPrimary }]}>
                  Renombrar sesion
                </Text>
              </Pressable>

              <Pressable
                disabled={busy}
                onPress={() => {
                  onTogglePin(session.id);
                  if (client) {
                    void client.updateSessionAnnotations(session.id, { pinned: !isPinned }).catch(() => {});
                  }
                  onClose();
                }}
                style={[
                  s.actionBtn,
                  { backgroundColor: appTheme.colors.bgElevated, borderColor: appTheme.colors.borderSubtle },
                ]}
              >
                <Text style={[s.actionText, { color: appTheme.colors.textPrimary }]}>
                  {isPinned ? 'Quitar fijado' : 'Fijar arriba'}
                </Text>
              </Pressable>

              <Pressable
                disabled={busy}
                onPress={() => {
                  onSetAnchor(isAnchor ? null : session.id);
                  onClose();
                }}
                style={[
                  s.actionBtn,
                  { backgroundColor: appTheme.colors.bgElevated, borderColor: appTheme.colors.borderSubtle },
                ]}
              >
                <Text style={[s.actionText, { color: appTheme.colors.accentWarm }]}>
                  {isAnchor ? 'Quitar como chat principal' : 'Definir como chat principal'}
                </Text>
              </Pressable>

              {session.provider === 'antigravity' ? (
                <Pressable
                  disabled={busy}
                  onPress={() => void handleFork()}
                  style={[
                    s.actionBtn,
                    { backgroundColor: appTheme.colors.bgElevated, borderColor: appTheme.colors.borderSubtle },
                  ]}
                >
                  <Text style={[s.actionText, { color: appTheme.colors.accentPrimary }]}>
                    Bifurcar conversacion (Fork)
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                disabled={busy}
                onPress={() =>
                  void patchAnnotation(
                    { archived: !session.archived },
                    session.archived ? 'Sesion restaurada.' : 'Sesion archivada.',
                  )
                }
                style={[
                  s.actionBtn,
                  {
                    backgroundColor: session.archived
                      ? appTheme.colors.bgElevated
                      : appTheme.colors.dangerBg,
                    borderColor: session.archived
                      ? appTheme.colors.borderSubtle
                      : appTheme.colors.dangerBorder,
                  },
                ]}
              >
                <Text
                  style={[
                    s.actionText,
                    {
                      color: session.archived
                        ? appTheme.colors.accentPrimary
                        : appTheme.colors.danger,
                    },
                  ]}
                >
                  {session.archived ? 'Desarchivar conversacion' : 'Archivar conversacion'}
                </Text>
              </Pressable>
            </View>
          )}

          {busy ? <ActivityIndicator color={appTheme.colors.accentPrimary} style={s.loader} /> : null}

          <Pressable onPress={onClose} style={s.closeBtn}>
            <Text style={[s.closeText, { color: appTheme.colors.textSecondary }]}>Cerrar</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: 22 },
  sheet: { borderRadius: 20, padding: 18, borderWidth: 1 },
  title: { fontSize: 16, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 3, marginBottom: 14 },
  errText: { fontSize: 12, marginBottom: 8, fontWeight: '600' },
  actions: { gap: 8 },
  actionBtn: {
    borderRadius: 12,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
  },
  actionText: { fontSize: 14, fontWeight: '600' },
  renameBox: { gap: 10 },
  input: { borderRadius: 12, padding: 12, minHeight: 44, borderWidth: 1, fontSize: 14 },
  renameRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  ghostBtn: {
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
  },
  ghostText: { fontSize: 13, fontWeight: '600' },
  saveBtn: {
    paddingHorizontal: 16,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 12,
  },
  saveText: { fontSize: 13, fontWeight: '700' },
  loader: { marginTop: 10 },
  closeBtn: { marginTop: 10, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  closeText: { fontSize: 13, fontWeight: '600' },
});
