import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import type { AipaBrokerClient, SavedAttachment } from '../../api/aipaClient';
import type { QuickPromptChip } from '../../services/quickPromptsHelpers';
import { useAppTheme } from '../../theme/useAppTheme';
import type { VoiceClipHistoryItem } from '../../voice/voiceClipHistory';
import { CameraIcon, CloseIcon, FileTextIcon, ImageIcon, MicIcon, PlusIcon, SendIcon } from '../icons';
import { QuickPromptChipsBar } from './QuickPromptChipsBar';
import { VoiceClipRetryBar } from './VoiceClipRetryBar';

interface PendingAttachment {
  localUri?: string;
  saved: SavedAttachment;
  label: string;
}

interface Props {
  sessionId: string;
  client: AipaBrokerClient | null;
  draft: string;
  onChangeDraft: (text: string) => void;
  busy: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  reviewBeforeSend: boolean;
  onToggleReviewBeforeSend: () => void;
  quickPrompts: QuickPromptChip[];
  voiceHistory: VoiceClipHistoryItem[];
  onOpenChipsEditor: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onStartVoice: () => Promise<void>;
  onStopVoice: (
    reviewMode: boolean,
    attachmentNotes?: string[],
    onSent?: () => void,
  ) => Promise<void>;
  onCancelVoice: () => Promise<void>;
  onRetryVoiceClip: (clip: VoiceClipHistoryItem) => Promise<void>;
  onDismissVoiceClip: (id: string) => Promise<void>;
}

export const TranscriptFooter: React.FC<Props> = ({
  sessionId,
  client,
  draft,
  onChangeDraft,
  busy,
  isRecording,
  isTranscribing,
  reviewBeforeSend,
  onToggleReviewBeforeSend,
  quickPrompts,
  voiceHistory,
  onOpenChipsEditor,
  onSendMessage,
  onStartVoice,
  onStopVoice,
  onCancelVoice,
  onRetryVoiceClip,
  onDismissVoiceClip,
}) => {
  const appTheme = useAppTheme();
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);

  const uploadLocalAsset = async (uri: string, name: string, mimeType: string) => {
    if (!client) return;
    setUploading(true);
    setAttachMenuOpen(false);
    try {
      const saved = await client.uploadAttachment(sessionId, { uri, name, mimeType });
      setPendingAttachments((prev) => [
        ...prev,
        {
          localUri: saved.kind === 'image' ? uri : undefined,
          saved,
          label: name,
        },
      ]);
    } catch (err) {
      Alert.alert(
        'Error al adjuntar',
        err instanceof Error ? err.message : 'No se pudo subir el archivo.',
      );
    } finally {
      setUploading(false);
    }
  };

  const handleCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permiso de camara', 'Activa el acceso a la camara en Ajustes.');
      return;
    }
    const res = await ImagePicker.launchCameraAsync({ quality: 0.8 });
    const asset = res.assets?.[0];
    if (res.canceled || !asset) return;
    await uploadLocalAsset(
      asset.uri,
      asset.fileName || `camera-${Date.now()}.jpg`,
      asset.mimeType || 'image/jpeg',
    );
  };

  const handleGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permiso de galeria', 'Activa el acceso a Fotos en Ajustes.');
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.85,
    });
    const asset = res.assets?.[0];
    if (res.canceled || !asset) return;
    const isVideo = asset.type === 'video' || (asset.mimeType ?? '').startsWith('video/');
    await uploadLocalAsset(
      asset.uri,
      asset.fileName || (isVideo ? `video-${Date.now()}.mp4` : `photo-${Date.now()}.jpg`),
      asset.mimeType || (isVideo ? 'video/mp4' : 'image/jpeg'),
    );
  };

  const handleDocument = async () => {
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    const asset = res.assets?.[0];
    if (res.canceled || !asset) return;
    await uploadLocalAsset(
      asset.uri,
      asset.name || `doc-${Date.now()}`,
      asset.mimeType || 'application/octet-stream',
    );
  };

  const handleChipPress = async (chip: QuickPromptChip) => {
    if (chip.mode === 'send') {
      await onSendMessage(chip.prompt);
      return;
    }
    const next = draft.trim() ? `${draft.trim()}\n${chip.prompt}` : chip.prompt;
    onChangeDraft(next);
  };

  const submitMessage = async () => {
    const text = draft.trim();
    if (!text && pendingAttachments.length === 0) return;

    const attachmentNotes = pendingAttachments.map(
      (att) => `[Archivo adjunto (${att.saved.kind}): ${att.saved.path}]`,
    );
    const composed = [...attachmentNotes, ...(text ? [text] : [])].join('\n');

    onChangeDraft('');
    setPendingAttachments([]);
    await onSendMessage(composed);
  };

  const canSend = (draft.trim().length > 0 || pendingAttachments.length > 0) && !busy && !uploading;

  return (
    <View
      style={[
        s.composer,
        { backgroundColor: appTheme.colors.bgSheet, borderTopColor: appTheme.colors.borderSubtle },
      ]}
    >
      <QuickPromptChipsBar
        chips={quickPrompts}
        disabled={busy}
        onPressChip={(chip) => void handleChipPress(chip)}
        onOpenEditor={onOpenChipsEditor}
      />

      <VoiceClipRetryBar
        clips={voiceHistory}
        isRetrying={busy}
        onRetryClip={(clip) => void onRetryVoiceClip(clip)}
        onDismissClip={(id) => void onDismissVoiceClip(id)}
      />

      {pendingAttachments.length > 0 ? (
        <View style={s.attachPreviewRow}>
          {pendingAttachments.map((att, idx) => (
            <View
              key={`${att.saved.filename}-${idx}`}
              style={[
                s.attachChip,
                { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderStrong },
              ]}
            >
              {att.localUri ? (
                <Image source={{ uri: att.localUri }} style={s.attachThumb} />
              ) : null}
              <Text style={[s.attachLabel, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
                {att.label}
              </Text>
              <TouchableOpacity
                onPress={() =>
                  setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                }
                accessibilityRole="button"
                accessibilityLabel="Quitar archivo adjunto"
              >
                <CloseIcon size={13} color={appTheme.colors.textSecondary} />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      ) : null}

      {attachMenuOpen ? (
        <View
          style={[
            s.attachMenu,
            { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderStrong },
          ]}
        >
          <TouchableOpacity onPress={() => void handleCamera()} style={s.attachMenuItem}>
            <CameraIcon size={15} color={appTheme.colors.accentPrimary} />
            <Text style={[s.attachMenuText, { color: appTheme.colors.textPrimary }]}>Camara</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => void handleGallery()} style={s.attachMenuItem}>
            <ImageIcon size={15} color={appTheme.colors.accentPrimary} />
            <Text style={[s.attachMenuText, { color: appTheme.colors.textPrimary }]}>Galeria</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => void handleDocument()} style={s.attachMenuItem}>
            <FileTextIcon size={15} color={appTheme.colors.accentPrimary} />
            <Text style={[s.attachMenuText, { color: appTheme.colors.textPrimary }]}>Documento</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={s.voiceRow}>
        {isRecording ? (
          <>
            <TouchableOpacity
              onPress={() => {
                const notes = pendingAttachments.map(
                  (att) => `[Archivo adjunto (${att.saved.kind}): ${att.saved.path}]`,
                );
                void onStopVoice(reviewBeforeSend, notes, () => setPendingAttachments([]));
              }}
              style={[s.voiceBtn, { backgroundColor: appTheme.planet.listeningColor, flex: 1 }]}
            >
              <Text style={[s.voiceBtnText, { color: appTheme.planet.badgeTextColor }]}>
                {reviewBeforeSend ? 'Detener y revisar' : 'Enviar voz'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void onCancelVoice()}
              style={[
                s.voiceBtn,
                {
                  backgroundColor: appTheme.colors.dangerBg,
                  borderColor: appTheme.colors.dangerBorder,
                  borderWidth: 1,
                },
              ]}
            >
              <Text style={[s.voiceBtnText, { color: appTheme.colors.danger }]}>Cancelar</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <TouchableOpacity
              onPress={() => void onStartVoice()}
              disabled={busy || isTranscribing}
              style={[
                s.voiceBtn,
                {
                  flex: 1,
                  backgroundColor: appTheme.colors.bgCard,
                  borderColor: appTheme.colors.borderStrong,
                  borderWidth: 1,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Dictar mensaje por voz"
            >
              {isTranscribing ? (
                <ActivityIndicator size="small" color={appTheme.colors.accentPrimary} />
              ) : (
                <MicIcon size={14} color={appTheme.colors.accentPrimary} />
              )}
              <Text style={[s.voiceBtnText, { color: appTheme.colors.textPrimary }]}>
                {isTranscribing ? 'Transcribiendo audio...' : 'Hablar'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={onToggleReviewBeforeSend}
              style={[
                s.reviewToggle,
                {
                  backgroundColor: reviewBeforeSend
                    ? appTheme.colors.accentPrimarySoft
                    : appTheme.colors.bgCard,
                  borderColor: reviewBeforeSend
                    ? appTheme.colors.accentPrimaryBorder
                    : appTheme.colors.borderSubtle,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Alternar revision de texto antes de enviar"
            >
              <Text
                style={[
                  s.reviewText,
                  {
                    color: reviewBeforeSend
                      ? appTheme.colors.accentPrimary
                      : appTheme.colors.textSecondary,
                  },
                ]}
              >
                Revisar
              </Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      <View style={s.inputRow}>
        <TouchableOpacity
          onPress={() => setAttachMenuOpen((v) => !v)}
          disabled={uploading}
          style={[
            s.attachBtn,
            {
              backgroundColor: appTheme.colors.bgCard,
              borderColor: attachMenuOpen
                ? appTheme.colors.accentPrimaryBorder
                : appTheme.colors.borderSubtle,
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Adjuntar foto o documento"
        >
          {uploading ? (
            <ActivityIndicator size="small" color={appTheme.colors.accentPrimary} />
          ) : (
            <PlusIcon size={18} color={appTheme.colors.textSecondary} />
          )}
        </TouchableOpacity>

        <TextInput
          value={draft}
          onChangeText={onChangeDraft}
          placeholder="Escribe un mensaje..."
          placeholderTextColor={appTheme.colors.textMuted}
          multiline
          style={[
            s.textInput,
            {
              backgroundColor: appTheme.colors.bgCard,
              borderColor: appTheme.colors.borderSubtle,
              color: appTheme.colors.textPrimary,
            },
          ]}
        />

        <TouchableOpacity
          onPress={() => void submitMessage()}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Enviar mensaje"
          style={[
            s.sendBtn,
            {
              backgroundColor: canSend ? appTheme.colors.accentPrimary : appTheme.colors.bgCard,
            },
          ]}
        >
          <SendIcon
            size={18}
            color={canSend ? appTheme.planet.badgeTextColor : appTheme.colors.textMuted}
          />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const s = StyleSheet.create({
  composer: {
    borderTopWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 6,
  },
  attachPreviewRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  attachChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    maxWidth: 190,
  },
  attachThumb: {
    width: 24,
    height: 24,
    borderRadius: 6,
  },
  attachLabel: {
    fontSize: 11.5,
    flexShrink: 1,
  },
  attachMenu: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  attachMenuItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 8,
  },
  attachMenuText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  voiceRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  voiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    minHeight: 40,
    paddingHorizontal: 14,
  },
  voiceBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  reviewToggle: {
    paddingHorizontal: 12,
    minHeight: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  attachBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    maxHeight: 110,
    fontSize: 14,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
