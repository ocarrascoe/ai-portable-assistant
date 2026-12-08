import { Alert, Platform } from 'react-native';

const KEY_TTS_ENABLED = 'aipa_tts_enabled';

interface SecureStoreLike {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, val: string) => Promise<void>;
}

function getSecureStore(): SecureStoreLike | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-secure-store') as SecureStoreLike;
  } catch {
    return null;
  }
}

export async function loadTtsPreference(): Promise<boolean> {
  const store = getSecureStore();
  if (!store?.getItemAsync) return false;
  try {
    return (await store.getItemAsync(KEY_TTS_ENABLED)) === 'true';
  } catch {
    return false;
  }
}

export async function saveTtsPreference(enabled: boolean): Promise<void> {
  const store = getSecureStore();
  if (!store?.setItemAsync) return;
  try {
    await store.setItemAsync(KEY_TTS_ENABLED, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage failures cleanly.
  }
}

interface LocalAuthModule {
  hasHardwareAsync?: () => Promise<boolean>;
  isEnrolledAsync?: () => Promise<boolean>;
  authenticateAsync?: (opts: {
    promptMessage: string;
    cancelLabel?: string;
    disableDeviceFallback?: boolean;
  }) => Promise<{ success?: boolean }>;
}

function getLocalAuth(): LocalAuthModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-local-authentication') as LocalAuthModule;
  } catch {
    return null;
  }
}

function confirmViaAlert(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Confirmar', style: 'destructive', onPress: () => resolve(true) },
    ]);
  });
}

export { interactionRequiresBiometric } from './biometricPolicy';

export async function confirmBiometricAction(
  promptMessage: string,
  detailText = '',
): Promise<boolean> {
  const auth = getLocalAuth();
  if (auth?.hasHardwareAsync && auth?.isEnrolledAsync && auth?.authenticateAsync) {
    try {
      const hasHw = await auth.hasHardwareAsync();
      const enrolled = hasHw ? await auth.isEnrolledAsync() : false;
      if (hasHw && enrolled) {
        const res = await auth.authenticateAsync({
          promptMessage,
          cancelLabel: 'Cancelar',
          disableDeviceFallback: false,
        });
        return Boolean(res?.success);
      }
    } catch {
      // Fallback cleanly if native LocalAuthentication module is unavailable.
    }
  }
  return confirmViaAlert(
    promptMessage,
    detailText || 'Confirma que autorizas esta accion en tu workstation.',
  );
}
