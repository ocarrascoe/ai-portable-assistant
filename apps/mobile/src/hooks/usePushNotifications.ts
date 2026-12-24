import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import type { AipaBrokerClient } from '../api/aipaClient';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export function getExpoProjectId(): string | undefined {
  const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)
    ?.eas?.projectId;
  return fromExtra || Constants.easConfig?.projectId || 'b23b8a8a-9b16-4ef4-849d-7b94bd1c2560';
}

export async function registerDevicePushToken(
  client: AipaBrokerClient,
  deviceName = 'AIPA iPhone',
  isCurrentProfile: () => boolean = () => true,
): Promise<{ ok: boolean; pushToken: string | null; message: string }> {
  if (Platform.OS === 'web') {
    return { ok: false, pushToken: null, message: 'Push nativo no disponible en web.' };
  }
  try {
    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    if (status !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== 'granted') {
      return {
        ok: false,
        pushToken: null,
        message: 'Permiso de notificaciones denegado en iOS.',
      };
    }

    const projectId = getExpoProjectId();
    const tokenResp = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    const pushToken = tokenResp.data;
    if (!pushToken) {
      return { ok: false, pushToken: null, message: 'No se obtuvo token Push del dispositivo.' };
    }

    if (!isCurrentProfile()) {
      return { ok: false, pushToken: null, message: 'El perfil cambio antes del registro Push.' };
    }
    const reg = await client.registerPushToken(pushToken, deviceName);
    return {
      ok: true,
      pushToken,
      message: `Registrado (${reg.registered_tokens} dispositivos activos).`,
    };
  } catch (err) {
    return {
      ok: false,
      pushToken: null,
      message: err instanceof Error ? err.message : 'No se pudo registrar el token Push.',
    };
  }
}

export function usePushNotifications(
  client: AipaBrokerClient | null,
  deviceName: string,
  onOpenFromNotification: (conversationId: string) => void,
  activeProfileId: string | null,
  isCurrentProfile: () => boolean,
) {
  const onOpenRef = useRef(onOpenFromNotification);
  onOpenRef.current = onOpenFromNotification;

  useEffect(() => {
    if (!client) return;
    let active = true;
    const canUseProfile = () => active && isCurrentProfile();
    void registerDevicePushToken(client, deviceName, canUseProfile);

    const openIfScoped = (data: { conversationId?: unknown; profileId?: unknown } | undefined) => {
      if (canUseProfile() && activeProfileId && data?.profileId === activeProfileId &&
          typeof data.conversationId === 'string' && data.conversationId.trim()) {
        onOpenRef.current(data.conversationId.trim());
      }
    };

    const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
      const data = resp?.notification?.request?.content?.data as
        | { conversationId?: unknown; profileId?: unknown }
        | undefined;
      openIfScoped(data);
    });

    Notifications.getLastNotificationResponseAsync()
      .then((resp) => {
        const data = resp?.notification?.request?.content?.data as
          | { conversationId?: unknown; profileId?: unknown }
          | undefined;
        openIfScoped(data);
      })
      .catch(() => {});

    return () => {
      active = false;
      sub.remove();
    };
  }, [client, deviceName, activeProfileId, isCurrentProfile]);
}
