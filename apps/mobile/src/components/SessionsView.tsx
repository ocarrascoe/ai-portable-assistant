import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { AgentSession, AipaBrokerClient, TranscriptMessage } from '../api/aipaClient';
import type { AppTheme } from '../theme/themes';
import { useVoiceCapture } from '../voice/useVoiceCapture';

interface SessionsViewProps {
  theme: AppTheme;
  client: AipaBrokerClient | null;
  voiceEnabled?: boolean;
  sessions: AgentSession[];
  selectedSessionId: string | null;
  transcript: TranscriptMessage[];
  busy: boolean;
  onSelectSession: (id: string) => void;
  onSendMessage: (sessionId: string, message: string) => Promise<void>;
  onStopSession: (sessionId: string) => Promise<void>;
  onCreateSession: (workspace: string, prompt: string) => Promise<void>;
}

export const SessionsView: React.FC<SessionsViewProps> = ({
  theme,
  client,
  voiceEnabled = true,
  sessions,
  selectedSessionId,
  transcript,
  busy,
  onSelectSession,
  onSendMessage,
  onStopSession,
  onCreateSession,
}) => {
  const [messageText, setMessageText] = useState('');
  const [newWorkspace, setNewWorkspace] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [showNewForm, setShowNewForm] = useState(false);
  const voiceCapture = useVoiceCapture();

  const selected = sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null;

  const handleSend = async () => {
    const trimmed = messageText.trim();
    if (!trimmed || !selected) return;
    setMessageText('');
    await onSendMessage(selected.id, trimmed);
  };

  const handleVoiceSend = async () => {
    if (!selected || !client) return;
    const text = await voiceCapture.stopAndTranscribe(client);
    const trimmed = text?.trim() ?? '';
    if (!trimmed) return;
    await onSendMessage(selected.id, trimmed);
  };

  const handleCreate = async () => {
    const ws = newWorkspace.trim();
    if (!ws) return;
    await onCreateSession(ws, newPrompt.trim());
    setNewWorkspace('');
    setNewPrompt('');
    setShowNewForm(false);
  };

  return (
    <View style={styles.container}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}>
          Sesiones de Agente
        </Text>
        <Pressable
          onPress={() => setShowNewForm((v) => !v)}
          style={[
            styles.actionChip,
            {
              backgroundColor: theme.colors.accentPrimarySoft,
              borderColor: theme.colors.accentPrimaryBorder,
            },
          ]}
        >
          <Text style={[styles.actionChipText, { color: theme.colors.accentPrimary }]}>
            {showNewForm ? 'Cancelar' : 'Nueva sesion'}
          </Text>
        </Pressable>
      </View>

      {showNewForm ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
          ]}
        >
          <TextInput
            value={newWorkspace}
            onChangeText={setNewWorkspace}
            placeholder="Ruta del workspace permitido"
            placeholderTextColor={theme.colors.textMuted}
            autoCapitalize="none"
            style={[
              styles.input,
              {
                backgroundColor: theme.colors.bgElevated,
                borderColor: theme.colors.borderSubtle,
                color: theme.colors.textPrimary,
              },
            ]}
          />
          <TextInput
            value={newPrompt}
            onChangeText={setNewPrompt}
            placeholder="Instruccion inicial (opcional)"
            placeholderTextColor={theme.colors.textMuted}
            style={[
              styles.input,
              {
                backgroundColor: theme.colors.bgElevated,
                borderColor: theme.colors.borderSubtle,
                color: theme.colors.textPrimary,
              },
            ]}
          />
          <Pressable
            onPress={() => void handleCreate()}
            disabled={busy}
            style={[styles.primaryBtn, { backgroundColor: theme.colors.activeChipBg }]}
          >
            <Text style={[styles.primaryBtnText, { color: theme.colors.activeChipText }]}>
              Crear Sesion
            </Text>
          </Pressable>
        </View>
      ) : null}

      {sessions.length === 0 ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
          ]}
        >
          <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
            No hay sesiones activas en el broker todavia.
          </Text>
        </View>
      ) : (
        sessions.map((session) => {
          const isSelected = selected?.id === session.id;
          return (
            <Pressable
              key={session.id}
              onPress={() => onSelectSession(session.id)}
              style={[
                styles.card,
                {
                  backgroundColor: isSelected
                    ? theme.colors.accentPrimarySoft
                    : theme.colors.bgCard,
                  borderColor: isSelected
                    ? theme.colors.accentPrimary
                    : theme.colors.borderSubtle,
                },
              ]}
            >
              <View style={styles.rowBetween}>
                <Text
                  style={[styles.cardTitle, { color: theme.colors.textPrimary }]}
                  numberOfLines={1}
                >
                  {session.title}
                </Text>
                <Text style={[styles.statusBadge, { color: theme.colors.accentWarm }]}>
                  {session.status}
                </Text>
              </View>
              <Text
                style={[styles.mutedText, { color: theme.colors.textSecondary }]}
                numberOfLines={1}
              >
                {session.provider} · {session.workspace}
              </Text>
            </Pressable>
          );
        })
      )}

      {selected ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
          ]}
        >
          <View style={styles.rowBetween}>
            <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
              Chat: {selected.title}
            </Text>
            {selected.status === 'running' ? (
              <Pressable
                onPress={() => void onStopSession(selected.id)}
                style={[
                  styles.stopBtn,
                  {
                    backgroundColor: theme.colors.dangerBg,
                    borderColor: theme.colors.dangerBorder,
                  },
                ]}
              >
                <Text style={[styles.stopBtnText, { color: theme.colors.danger }]}>Detener</Text>
              </Pressable>
            ) : null}
          </View>

          {transcript.length === 0 ? (
            <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
              Sin mensajes recientes en esta sesion.
            </Text>
          ) : (
            transcript.slice(-8).map((msg) => (
              <View
                key={msg.id}
                style={[
                  styles.bubble,
                  {
                    backgroundColor:
                      msg.role === 'user'
                        ? theme.colors.accentPrimarySoft
                        : theme.colors.bgElevated,
                    borderColor: theme.colors.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.bubbleRole, { color: theme.colors.textMuted }]}>
                  {msg.role}
                </Text>
                <Text style={[styles.bubbleText, { color: theme.colors.textPrimary }]}>
                  {msg.content}
                </Text>
              </View>
            ))
          )}

          {voiceCapture.error ? (
            <View
              style={[
                styles.voiceErrorBox,
                {
                  backgroundColor: theme.colors.dangerBg,
                  borderColor: theme.colors.dangerBorder,
                },
              ]}
            >
              <Text style={[styles.voiceErrorText, { color: theme.colors.danger }]}>
                {voiceCapture.error}
              </Text>
            </View>
          ) : null}

          <View style={styles.composerBox}>
            <TextInput
              value={messageText}
              onChangeText={setMessageText}
              placeholder="Enviar instruccion al agente..."
              placeholderTextColor={theme.colors.textMuted}
              editable={!voiceCapture.isRecording && !voiceCapture.isTranscribing}
              style={[
                styles.input,
                {
                  backgroundColor: theme.colors.bgElevated,
                  borderColor: theme.colors.borderSubtle,
                  color: theme.colors.textPrimary,
                },
              ]}
            />

            {voiceCapture.isRecording ? (
              <View style={styles.composerActionsRow}>
                <Text style={[styles.recordingStatus, { color: theme.colors.accentWarm }]}>
                  Grabando audio...
                </Text>
                <View style={styles.composerBtnGroup}>
                  <Pressable
                    onPress={() => void voiceCapture.cancelRecording()}
                    accessibilityRole="button"
                    style={[
                      styles.secondaryBtn,
                      {
                        backgroundColor: theme.colors.dangerBg,
                        borderColor: theme.colors.dangerBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: theme.colors.danger }]}>
                      Cancelar
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleVoiceSend()}
                    disabled={busy || !client}
                    accessibilityRole="button"
                    style={[
                      styles.sendBtn,
                      {
                        backgroundColor: theme.colors.activeChipBg,
                        opacity: busy || !client ? 0.55 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.primaryBtnText, { color: theme.colors.activeChipText }]}>
                      Enviar
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.composerActionsRow}>
                {voiceCapture.isTranscribing ? (
                  <Text style={[styles.recordingStatus, { color: theme.colors.accentPrimary }]}>
                    Transcribiendo audio...
                  </Text>
                ) : (
                  <View style={styles.composerSpacer} />
                )}
                <View style={styles.composerBtnGroup}>
                  {voiceEnabled ? (
                    <Pressable
                      onPress={() => void voiceCapture.startRecording()}
                      disabled={busy || voiceCapture.isTranscribing || !client}
                      accessibilityRole="button"
                      style={[
                        styles.secondaryBtn,
                        {
                          backgroundColor: theme.colors.accentPrimarySoft,
                          borderColor: theme.colors.accentPrimaryBorder,
                          opacity: busy || voiceCapture.isTranscribing || !client ? 0.55 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.secondaryBtnText, { color: theme.colors.accentPrimary }]}
                      >
                        Hablar
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => void handleSend()}
                    disabled={busy || voiceCapture.isTranscribing || !messageText.trim()}
                    accessibilityRole="button"
                    style={[
                      styles.sendBtn,
                      {
                        backgroundColor: theme.colors.activeChipBg,
                        opacity:
                          busy || voiceCapture.isTranscribing || !messageText.trim() ? 0.55 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.primaryBtnText, { color: theme.colors.activeChipText }]}>
                      Enviar
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { gap: 10 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  actionChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  actionChipText: { fontSize: 13, fontWeight: '700' },
  card: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: { fontSize: 14, fontWeight: '700', flex: 1, flexShrink: 1 },
  statusBadge: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  mutedText: { fontSize: 13 },
  input: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: { fontSize: 14, fontWeight: '700' },
  stopBtn: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  stopBtnText: { fontSize: 12, fontWeight: '700' },
  bubble: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 2,
  },
  bubbleRole: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  bubbleText: { fontSize: 13, lineHeight: 18 },
  composerBox: { gap: 8, marginTop: 4 },
  composerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  composerSpacer: { flex: 1 },
  composerBtnGroup: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  recordingStatus: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  voiceErrorBox: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  voiceErrorText: { fontSize: 12, lineHeight: 17 },
  secondaryBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700' },
  sendBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
