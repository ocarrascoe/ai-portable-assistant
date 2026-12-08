import React, { useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Speech from 'expo-speech';
import type { AipaBrokerClient, TranscriptMessage } from '../../api/aipaClient';
import { useAppTheme } from '../../theme/useAppTheme';
import { CopyIcon, SpeakerIcon, SpeakerOffIcon } from '../icons';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { markdownToSpeechText } from '../markdownSpeech';
import { AgentQuestionCard } from './AgentQuestionCard';

interface Props {
  message: TranscriptMessage;
  client: AipaBrokerClient | null;
  onSendAnswer: (text: string) => Promise<void>;
}

export const AgentMessageBubble: React.FC<Props> = ({
  message,
  client,
  onSendAnswer,
}) => {
  const appTheme = useAppTheme();
  const [speaking, setSpeaking] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!message.content) return;
    await Clipboard.setStringAsync(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (message.step_type === 'QUESTION' && message.question_data) {
    return (
      <AgentQuestionCard
        questionData={message.question_data}
        onAnswer={async (answer) => {
          await onSendAnswer(answer);
        }}
      />
    );
  }

  const isUser = message.role === 'user';

  const toggleSpeak = () => {
    if (speaking) {
      Speech.stop();
      setSpeaking(false);
      return;
    }
    const clean = markdownToSpeechText(message.content);
    if (!clean) return;
    Speech.stop();
    setSpeaking(true);
    Speech.speak(clean, {
      language: 'es-ES',
      rate: 1.04,
      onDone: () => setSpeaking(false),
      onStopped: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const resolvedImageUri =
    message.image_url && client
      ? message.image_url.startsWith('http')
        ? message.image_url
        : `${client.baseUrl}${message.image_url}`
      : null;

  return (
    <View
      style={[
        s.bubble,
        isUser
          ? {
              alignSelf: 'flex-end',
              backgroundColor: appTheme.colors.accentPrimarySoft,
              borderColor: appTheme.colors.accentPrimaryBorder,
              maxWidth: '88%',
            }
          : {
              alignSelf: 'stretch',
              backgroundColor: appTheme.colors.bgCard,
              borderColor: appTheme.colors.borderSubtle,
            },
      ]}
    >
      <View style={s.bubbleHeader}>
        <Text
          style={[
            s.roleLabel,
            { color: isUser ? appTheme.colors.accentPrimary : appTheme.colors.accentWarm },
          ]}
        >
          {isUser ? 'Tu' : 'Asistente'}
        </Text>

        <View style={s.bubbleActions}>
          <TouchableOpacity
            onPress={() => void handleCopy()}
            style={[
              s.ttsBtn,
              {
                backgroundColor: copied
                  ? appTheme.colors.accentPrimarySoft
                  : appTheme.colors.bgElevated,
                borderColor: copied
                  ? appTheme.colors.accentPrimaryBorder
                  : appTheme.colors.borderSubtle,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Copiar mensaje"
          >
            <CopyIcon
              size={12}
              color={copied ? appTheme.colors.accentPrimary : appTheme.colors.textSecondary}
            />
            <Text
              style={[
                s.ttsText,
                { color: copied ? appTheme.colors.accentPrimary : appTheme.colors.textSecondary },
              ]}
            >
              {copied ? 'Copiado' : 'Copiar'}
            </Text>
          </TouchableOpacity>

          {!isUser ? (
            <TouchableOpacity
              onPress={toggleSpeak}
              style={[
                s.ttsBtn,
                {
                  backgroundColor: speaking
                    ? appTheme.colors.accentPrimarySoft
                    : appTheme.colors.bgElevated,
                  borderColor: speaking
                    ? appTheme.colors.accentPrimaryBorder
                    : appTheme.colors.borderSubtle,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={speaking ? 'Detener lectura en voz alta' : 'Escuchar respuesta'}
            >
              {speaking ? (
                <SpeakerOffIcon size={12} color={appTheme.colors.accentPrimary} />
              ) : (
                <SpeakerIcon size={12} color={appTheme.colors.textSecondary} />
              )}
              <Text
                style={[
                  s.ttsText,
                  { color: speaking ? appTheme.colors.accentPrimary : appTheme.colors.textSecondary },
                ]}
              >
                {speaking ? 'Detener' : 'Escuchar'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {resolvedImageUri && client ? (
        <Image
          source={{ uri: resolvedImageUri, headers: client.authHeaders }}
          style={s.imgPreview}
          resizeMode="cover"
        />
      ) : null}

      {isUser ? (
        <Text style={[s.userMsgText, { color: appTheme.colors.textPrimary }]}>
          {message.content}
        </Text>
      ) : (
        <MarkdownRenderer content={message.content} />
      )}
    </View>
  );
};

const s = StyleSheet.create({
  bubble: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 6,
  },
  bubbleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bubbleActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  roleLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  ttsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  ttsText: {
    fontSize: 11,
    fontWeight: '600',
  },
  imgPreview: {
    width: '100%',
    height: 160,
    borderRadius: 12,
    marginVertical: 4,
  },
  userMsgText: {
    fontSize: 14.5,
    lineHeight: 20,
  },
});
