import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Speech from 'expo-speech';
import type { DiagnosticsResponse, AipaBrokerClient } from '../../api/aipaClient';
import { registerDevicePushToken } from '../../hooks/usePushNotifications';
import { AppTheme } from '../../theme/themes';
import { theme } from '../../theme/tokens';
import { useThemedStyles } from '../../theme/useAppTheme';
import { ModalCloseButton } from '../ui/ModalCloseButton';

interface Props {
  visible: boolean;
  client: AipaBrokerClient | null;
  deviceName: string;
  onClose: () => void;
}

export const NetworkHealthModal: React.FC<Props> = ({
  visible,
  client,
  deviceName,
  onClose,
}) => {
  const { styles: s, appTheme } = useThemedStyles(createStyles);
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    const t0 = Date.now();
    try {
      const res = await client.getHealthDiagnostics();
      setLatencyMs(Date.now() - t0);
      setDiag(res);
      setErrorMsg(null);
    } catch (err) {
      setLatencyMs(Date.now() - t0);
      setErrorMsg(err instanceof Error ? err.message : 'Broker inalcanzable.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [visible, refresh]);

  const handleRegisterPush = async () => {
    if (!client) return;
    setFeedback('Solicitando token Push...');
    const res = await registerDevicePushToken(client, deviceName);
    setFeedback(res.message);
    void refresh();
  };

  const handleTestPush = async () => {
    if (!client) return;
    setFeedback('Enviando notificacion Push de prueba...');
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'AIPA Assistant',
          body: 'Prueba local: las notificaciones llegan a tu pantalla de bloqueo.',
          sound: true,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: 5,
        },
      });
      const res = await client.sendTestPush();
      setFeedback(
        `Alerta local en 5s + Push remoto (${res.recipients} destinatarios). Bloquea el iPhone para probar.`,
      );
      void refresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Error al probar Push.');
    }
  };

  const handleTestTts = () => {
    Speech.stop();
    Speech.speak('Voz de AIPA activa y funcionando correctamente en español.', {
      language: 'es-ES',
      rate: 1.04,
    });
    setFeedback('Reproduciendo prueba de voz.');
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={s.card}>
          <View style={s.header}>
            <Text style={s.title}>Salud de Red y Notificaciones</Text>
            <ModalCloseButton onPress={onClose} label="Cerrar diagnostico" />
          </View>

          <ScrollView contentContainerStyle={s.scrollContent}>
            {errorMsg ? <Text style={s.errBanner}>{errorMsg}</Text> : null}
            {feedback ? <Text style={s.okBanner}>{feedback}</Text> : null}

            {loading && !diag ? (
              <View style={s.loaderWrap}>
                <ActivityIndicator color={appTheme.colors.accentPrimary} />
              </View>
            ) : diag ? (
              <>
                <View style={s.section}>
                  <Text style={s.secTitle}>Broker y Conectividad</Text>
                  <Text style={s.row}>
                    Estado: {diag.status} · Perfil: {diag.profile} · Latencia: {latencyMs ?? '-'} ms
                  </Text>
                  <Text style={s.row}>LAN IP: {diag.network.lan_ip || 'No detectada'}</Text>
                  <Text style={s.row}>
                    Tailscale: {diag.network.tailscale.running ? 'Activo' : 'Inactivo'}{' '}
                    {diag.network.tailscale.ip ? `(${diag.network.tailscale.ip})` : ''}
                  </Text>
                  {diag.network.tailscale.dns_name ? (
                    <Text style={s.row}>DNS: {diag.network.tailscale.dns_name}</Text>
                  ) : null}
                  <Text style={s.row}>
                    Servicio launchd: {diag.launchd.state}{' '}
                    {diag.launchd.pid ? `(PID ${diag.launchd.pid})` : ''}
                  </Text>
                  <Text style={s.row}>
                    Agente ({diag.agent.provider}):{' '}
                    {diag.agent.connected ? 'Conectado' : 'Desconectado'}
                  </Text>
                </View>

                <View style={s.section}>
                  <Text style={s.secTitle}>Notificaciones Push</Text>
                  <Text style={s.row}>
                    Tokens Expo registrados: {diag.push.token_count} · ntfy:{' '}
                    {diag.push.ntfy_configured ? 'Configurado' : 'No configurado'}
                  </Text>
                  {diag.push.tokens_preview.map((tp, idx) => (
                    <Text key={idx} style={s.row}>
                      · {tp}
                    </Text>
                  ))}
                  {diag.push.last_error ? (
                    <Text style={s.errText}>Ultimo error: {diag.push.last_error}</Text>
                  ) : null}
                </View>
              </>
            ) : null}

            <View style={s.actions}>
              <TouchableOpacity onPress={() => void handleRegisterPush()} style={s.btnSecondary}>
                <Text style={s.btnSecText}>Registrar Push</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => void handleTestPush()} style={s.btnPrimary}>
                <Text style={s.btnPriText}>Probar Push</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleTestTts} style={s.btnSecondary}>
                <Text style={s.btnSecText}>Probar Voz TTS</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => void refresh()} style={s.btnSecondary}>
                <Text style={s.btnSecText}>Actualizar</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (t: AppTheme) => ({
  backdrop: {
    flex: 1,
    backgroundColor: t.colors.backdrop,
    justifyContent: 'center' as const,
    padding: 16,
  },
  card: {
    backgroundColor: t.colors.bgModal,
    borderRadius: theme.radii.sheet,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    maxHeight: '85%',
    padding: 16,
  },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: 10,
  },
  title: { color: t.colors.textPrimary, fontSize: 16, fontWeight: '700' as const, flex: 1 },
  scrollContent: { gap: 10, paddingBottom: 8 },
  loaderWrap: { padding: 24, alignItems: 'center' as const },
  section: {
    backgroundColor: t.colors.bgCard,
    borderRadius: theme.radii.card,
    padding: 12,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    gap: 4,
  },
  secTitle: {
    color: t.colors.accentPrimary,
    fontSize: 11.5,
    fontWeight: '700' as const,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.6,
  },
  row: { color: t.colors.textSecondary, fontSize: 12.5, lineHeight: 17 },
  errText: { color: t.colors.danger, fontSize: 12, marginTop: 2 },
  okBanner: {
    color: t.colors.accentPrimary,
    fontSize: 12,
    backgroundColor: t.colors.accentPrimarySoft,
    padding: 10,
    borderRadius: 8,
  },
  errBanner: {
    color: t.colors.danger,
    fontSize: 12,
    backgroundColor: t.colors.dangerBg,
    padding: 10,
    borderRadius: 8,
  },
  actions: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 4 },
  btnSecondary: {
    backgroundColor: t.colors.bgElevated,
    borderRadius: 12,
    minHeight: 44,
    justifyContent: 'center' as const,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
  },
  btnSecText: { color: t.colors.textPrimary, fontSize: 12, fontWeight: '600' as const },
  btnPrimary: {
    backgroundColor: t.colors.accentPrimary,
    borderRadius: 12,
    minHeight: 44,
    justifyContent: 'center' as const,
    paddingHorizontal: 14,
  },
  btnPriText: { color: t.planet.badgeTextColor, fontSize: 12, fontWeight: '700' as const },
});
