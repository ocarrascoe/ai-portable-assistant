import { useCallback, useMemo, useState } from 'react';
import type { RecordingOptions } from 'expo-audio';
import type { AipaBrokerClient } from '../api/aipaClient';

export interface VoiceRecorderLike {
  uri: string | null;
  isRecording: boolean;
  prepareToRecordAsync: (options?: Partial<RecordingOptions>) => Promise<void>;
  record: () => void;
  stop: () => Promise<void>;
}

export interface ExpoAudioAdapter {
  useAudioRecorder: (options: RecordingOptions) => VoiceRecorderLike;
  requestRecordingPermissionsAsync: () => Promise<{ granted: boolean; status?: string }>;
  setAudioModeAsync: (mode: {
    allowsRecording?: boolean;
    playsInSilentMode?: boolean;
  }) => Promise<void>;
  highQualityPreset: RecordingOptions;
}

function loadExpoAudioAdapter(): ExpoAudioAdapter | null {
  try {
    // Load expo-audio lazily so Node/Vitest tests do not fail evaluating native shims at import time.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-audio') as typeof import('expo-audio');
    if (!mod?.useAudioRecorder || !mod?.RecordingPresets?.HIGH_QUALITY) {
      return null;
    }
    const requestPermissions =
      typeof mod.AudioModule?.requestRecordingPermissionsAsync === 'function'
        ? () => mod.AudioModule.requestRecordingPermissionsAsync()
        : () => mod.requestRecordingPermissionsAsync();

    return {
      useAudioRecorder: mod.useAudioRecorder,
      requestRecordingPermissionsAsync: requestPermissions,
      setAudioModeAsync: mod.setAudioModeAsync,
      highQualityPreset: mod.RecordingPresets.HIGH_QUALITY,
    };
  } catch {
    return null;
  }
}

export async function startRecorderCapture(
  adapter: ExpoAudioAdapter,
  recorder: VoiceRecorderLike,
): Promise<void> {
  const permission = await adapter.requestRecordingPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Permiso de microfono denegado. Activalo en Ajustes para dictar comandos.');
  }

  await adapter.setAudioModeAsync({
    allowsRecording: true,
    playsInSilentMode: true,
  });

  await recorder.prepareToRecordAsync();
  recorder.record();
}

export async function stopRecorderAndTranscribe(
  adapter: ExpoAudioAdapter,
  recorder: VoiceRecorderLike,
  client: AipaBrokerClient,
  language?: string,
): Promise<string> {
  try {
    await recorder.stop();
  } finally {
    await adapter
      .setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      })
      .catch(() => {});
  }

  const uri = recorder.uri?.trim() ?? '';
  if (!uri) {
    throw new Error('No se obtuvo ningun archivo de audio grabado.');
  }

  return client.transcribeAudio(uri, language);
}

export async function cancelRecorderCapture(
  adapter: ExpoAudioAdapter,
  recorder: VoiceRecorderLike,
): Promise<void> {
  if (recorder.isRecording) {
    await recorder.stop().catch(() => {});
  }
  await adapter
    .setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    })
    .catch(() => {});
}

export interface UseVoiceCaptureResult {
  supported: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  error: string | null;
  clearError: () => void;
  startRecording: () => Promise<boolean>;
  stopAndTranscribe: (client: AipaBrokerClient, language?: string) => Promise<string | null>;
  cancelRecording: () => Promise<void>;
}

export function useVoiceCapture(injectedAdapter?: ExpoAudioAdapter): UseVoiceCaptureResult {
  const adapter = useMemo(
    () => injectedAdapter ?? loadExpoAudioAdapter(),
    [injectedAdapter],
  );
  const recorder = adapter ? adapter.useAudioRecorder(adapter.highQualityPreset) : null;

  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const startRecording = useCallback(async (): Promise<boolean> => {
    if (!adapter || !recorder) {
      setError('La grabacion de audio no esta disponible en este entorno.');
      return false;
    }

    setError(null);
    try {
      await startRecorderCapture(adapter, recorder);
      setIsRecording(true);
      return true;
    } catch (err) {
      setIsRecording(false);
      setError(err instanceof Error ? err.message : 'No se pudo iniciar la grabacion.');
      return false;
    }
  }, [adapter, recorder]);

  const stopAndTranscribe = useCallback(
    async (client: AipaBrokerClient, language?: string): Promise<string | null> => {
      if (!adapter || !recorder) {
        setError('La grabacion de audio no esta disponible en este entorno.');
        return null;
      }

      setIsRecording(false);
      setIsTranscribing(true);
      setError(null);
      try {
        const text = await stopRecorderAndTranscribe(adapter, recorder, client, language);
        return text;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo transcribir el audio.');
        return null;
      } finally {
        setIsTranscribing(false);
      }
    },
    [adapter, recorder],
  );

  const cancelRecording = useCallback(async (): Promise<void> => {
    setIsRecording(false);
    setError(null);
    if (!adapter || !recorder) return;
    await cancelRecorderCapture(adapter, recorder);
  }, [adapter, recorder]);

  return {
    supported: Boolean(adapter && recorder),
    isRecording,
    isTranscribing,
    error,
    clearError,
    startRecording,
    stopAndTranscribe,
    cancelRecording,
  };
}
