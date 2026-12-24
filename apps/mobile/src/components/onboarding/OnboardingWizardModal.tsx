import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  createAipaClient,
  type AgentProvider,
  type AgentSession,
  type SecurityProfile,
  type TrackerProvider,
  type WorkspaceEntry,
} from '../../api/aipaClient';
import { buildCustomizationPrompt } from '../../extensions/registry';
import {
  DEFAULT_TARGET_DEVICES,
  parseAipaPairingUri,
  profileStore,
  useProfileStore,
  type CandidateProfileInput,
  type TargetDevice,
} from '../../store/useProfileStore';
import type { AppTheme } from '../../theme/themes';
import { CopyCommandCard } from './CopyCommandCard';
import {
  CREATE_ANCHOR_SENTINEL,
  OnboardingStepAnchorAndNext,
} from './OnboardingStepAnchorAndNext';
import {
  AGENT_PROVIDER_OPTIONS,
  buildPairingAssistantPrompt,
  getAgentProviderOption,
} from './providerCatalog';

interface OnboardingWizardModalProps {
  visible: boolean;
  theme: AppTheme;
  initialPairingUri?: string | null;
  canDismiss: boolean;
  onClose: () => void;
  onPaired?: () => void;
  onOpenSession?: (session: AgentSession) => void;
}

type WizardStep = 1 | 2 | 3;

export const OnboardingWizardModal: React.FC<OnboardingWizardModalProps> = ({
  visible,
  theme,
  initialPairingUri,
  canDismiss,
  onClose,
  onPaired,
  onOpenSession,
}) => {
  const verifyAndSaveCandidate = useProfileStore((s) => s.verifyAndSaveCandidate);
  const setProfileAnchorSession = useProfileStore((s) => s.setProfileAnchorSession);
  const isVerifying = useProfileStore((s) => s.isVerifying);
  const lastVerificationError = useProfileStore((s) => s.lastVerificationError);
  const clearVerificationError = useProfileStore((s) => s.clearVerificationError);

  const [step, setStep] = useState<WizardStep>(1);
  const [assistantName, setAssistantName] = useState('AIPA');
  const [targetDevices, setTargetDevices] = useState<TargetDevice[]>([...DEFAULT_TARGET_DEVICES]);
  const [profile, setProfile] = useState<SecurityProfile>('enterprise_safe');
  const [agentProvider, setAgentProvider] = useState<AgentProvider>('copilot');
  const [trackerProvider, setTrackerProvider] = useState<TrackerProvider>('none');
  const [pairingUri, setPairingUri] = useState('');
  const [brokerUrl, setBrokerUrl] = useState('');
  const [token, setToken] = useState('');
  const [pairingCode, setPairingCode] = useState<string | undefined>(undefined);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [pairedProfileId, setPairedProfileId] = useState<string | null>(null);
  const [anchorSessionId, setAnchorSessionId] = useState<string | null>(null);
  const [anchorCandidates, setAnchorCandidates] = useState<AgentSession[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceEntry[]>([]);
  const [newAnchorWorkspace, setNewAnchorWorkspace] = useState('');
  const [sendToAnchorOnFinish, setSendToAnchorOnFinish] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [loadingAnchors, setLoadingAnchors] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const anchorRequest = useRef(0);

  useEffect(() => {
    anchorRequest.current += 1;
    if (!visible) return;
    clearVerificationError();
    setLocalError(null);
    setPairedProfileId(null);
    setFinishing(false);
    if (initialPairingUri) {
      applyUri(initialPairingUri);
    } else {
      setStep(1);
      setAssistantName('AIPA');
      setTargetDevices([...DEFAULT_TARGET_DEVICES]);
      setProfile('enterprise_safe');
      setAgentProvider('copilot');
      setTrackerProvider('none');
      setPairingUri('');
      setBrokerUrl('');
      setToken('');
      setPairingCode(undefined);
      setShowSetupGuide(false);
      setAnchorSessionId(null);
      setAnchorCandidates([]);
      setWorkspaces([]);
      setNewAnchorWorkspace('');
      setSendToAnchorOnFinish(false);
    }
  }, [visible, initialPairingUri, clearVerificationError]);

  const loadAnchorCandidates = async (targetUrl: string, targetToken: string) => {
    const cleanUrl = targetUrl.trim().replace(/\/+$/, '');
    const cleanToken = targetToken.trim();
    if (!cleanUrl || !cleanToken) return;
    const request = ++anchorRequest.current;
    const epoch = profileStore.getState().profileEpoch;
    setLoadingAnchors(true);
    setLocalError(null);
    try {
      const client = createAipaClient(cleanUrl, cleanToken);
      const [list, wsList] = await Promise.all([
        client.listSessions(),
        client.listWorkspaces().catch(() => []),
      ]);
      if (request !== anchorRequest.current || profileStore.getState().profileEpoch !== epoch) return;
      const primary = list.filter((item) => !item.is_subagent);
      const pool = primary.length > 0 ? primary : list;
      setAnchorCandidates(pool.slice(0, 8));
      setWorkspaces(wsList);
      setNewAnchorWorkspace((prev) => prev || wsList[0]?.path || pool[0]?.workspace || '');
      setAnchorSessionId((prev) => prev || pool[0]?.id || CREATE_ANCHOR_SENTINEL);
    } catch (err) {
      if (request === anchorRequest.current && profileStore.getState().profileEpoch === epoch) {
        setLocalError(
          err instanceof Error ? err.message : 'No se pudieron consultar las sesiones.',
        );
      }
    } finally {
      if (request === anchorRequest.current) setLoadingAnchors(false);
    }
  };

  const clearAnchorCandidates = () => {
    anchorRequest.current += 1;
    setAnchorCandidates([]);
    setWorkspaces([]);
    setAnchorSessionId(null);
    setNewAnchorWorkspace('');
    setLoadingAnchors(false);
  };

  const applyUri = (raw: string) => {
    clearAnchorCandidates();
    setPairingUri(raw);
    const parsed = parseAipaPairingUri(raw);
    if (!parsed.ok) {
      setLocalError(parsed.error);
      return;
    }
    setLocalError(null);
    setBrokerUrl(parsed.data.url);
    setToken(parsed.data.token);
    setPairingCode(parsed.data.pairingCode);
    setProfile(parsed.data.profile);
    setAgentProvider(parsed.data.agentProvider);
    setTrackerProvider(parsed.data.trackerProvider);
    setStep(2);
  };

  const handleToggleTargetDevice = (device: TargetDevice) => {
    setTargetDevices((prev) => {
      if (prev.includes(device)) {
        return prev.length > 1 ? prev.filter((item) => item !== device) : prev;
      }
      return [...prev, device];
    });
  };

  const handleSubmitVerification = async () => {
    setLocalError(null);
    const initialAnchor =
      anchorSessionId && anchorSessionId !== CREATE_ANCHOR_SENTINEL ? anchorSessionId : null;
    const candidate: CandidateProfileInput = {
      label: profile === 'enterprise_safe' ? 'Trabajo' : 'Personal',
      assistantName: assistantName.trim() || 'AIPA',
      targetDevices,
      brokerUrl,
      token,
      ...(pairingCode ? { pairingCode } : {}),
      profile,
      agentProvider,
      trackerProvider,
      anchorSessionId: initialAnchor,
    };

    const result = await verifyAndSaveCandidate(candidate);
    if (result.ok) {
      setPairedProfileId(result.profile.id);
      void loadAnchorCandidates(result.profile.brokerUrl, result.profile.token);
      setStep(3);
    }
  };

  const handleFinishStep3 = async () => {
    setLocalError(null);
    const state = profileStore.getState();
    const pairedProfile = state.profiles.find((item) => item.id === pairedProfileId);
    if (!pairedProfile || state.activeProfileId !== pairedProfileId) {
      setLocalError('El perfil cambio. Vuelve a verificar la conexion antes de continuar.');
      return;
    }
    const epoch = state.profileEpoch;
    const stillCurrent = () => {
      if (profileStore.getState().profileEpoch === epoch) return true;
      setLocalError('El perfil cambio. Vuelve a verificar la conexion antes de continuar.');
      return false;
    };
    setFinishing(true);
    try {
      const client = createAipaClient(pairedProfile.brokerUrl, pairedProfile.token);
      const cleanName = pairedProfile.assistantName?.trim() || 'AIPA';
      const promptText = sendToAnchorOnFinish
        ? buildCustomizationPrompt({
            assistantName: cleanName,
            profile: pairedProfile.profile,
            agentProvider: pairedProfile.agentProvider,
            trackerProvider: pairedProfile.trackerProvider,
            repoWorkflow: 'skip',
            visibility: 'ask',
          })
        : '';

      let openedSession: AgentSession | null = null;
      if (anchorSessionId === CREATE_ANCHOR_SENTINEL) {
        const wsPath = newAnchorWorkspace.trim() || workspaces[0]?.path;
        if (!wsPath) {
          setLocalError('Indica una ruta de workspace permitida para iniciar el chat.');
          setFinishing(false);
          return;
        }
        const created = await client.createSession({
          workspace: wsPath,
          title: `Asistente ${cleanName}`,
          initial_prompt: promptText || undefined,
        });
        if (!stillCurrent()) return;
        if (pairedProfileId) setProfileAnchorSession(pairedProfileId, created.id);
        openedSession = created;
      } else if (anchorSessionId) {
        if (pairedProfileId) setProfileAnchorSession(pairedProfileId, anchorSessionId);
        if (promptText) {
          await client.sendMessage(anchorSessionId, promptText);
          if (!stillCurrent()) return;
        }
        openedSession = anchorCandidates.find((c) => c.id === anchorSessionId) ?? null;
      }

      if (!stillCurrent()) return;
      onPaired?.();
      onClose();
      if (openedSession && sendToAnchorOnFinish && onOpenSession) {
        onOpenSession(openedSession);
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'No se pudo finalizar la configuracion inicial.',
      );
    } finally {
      setFinishing(false);
    }
  };

  const refreshPairedAnchors = () => {
    const state = profileStore.getState();
    const paired = state.profiles.find((item) => item.id === pairedProfileId);
    if (!paired || state.activeProfileId !== pairedProfileId) {
      setLocalError('El perfil cambio. Vuelve a verificar la conexion antes de continuar.');
      return;
    }
    void loadAnchorCandidates(paired.brokerUrl, paired.token);
  };

  const cleanName = assistantName.trim() || 'AIPA';
  const errorBanner = localError || lastVerificationError;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        if (canDismiss) onClose();
      }}
    >
      <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.colors.bgModal }]}>
        <View style={[styles.header, { borderBottomColor: theme.colors.borderSubtle }]}>
          <View style={styles.headerTitleBox}>
            <Text style={[styles.headerTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
              Configurar {cleanName}
            </Text>
            <Text style={[styles.headerSub, { color: theme.colors.textSecondary }]} numberOfLines={1}>
              AI Portable Assistant · Paso {step} de 3
            </Text>
          </View>
          {canDismiss ? (
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Cerrar asistente"
              style={[
                styles.closeBtn,
                {
                  backgroundColor: theme.colors.bgCard,
                  borderColor: theme.colors.borderSubtle,
                },
              ]}
            >
              <Text style={[styles.closeBtnText, { color: theme.colors.textPrimary }]}>Cerrar</Text>
            </Pressable>
          ) : null}
        </View>

        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {step === 1 ? (
            <View style={styles.section}>
              <Text style={[styles.stepTitle, { color: theme.colors.textPrimary }]}>
                1. Tu Asistente
              </Text>
              <Text style={[styles.stepHint, { color: theme.colors.textSecondary }]}>
                Dale un nombre una sola vez y elige el nivel de seguridad para esta conexion.
              </Text>

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                Nombre de tu asistente
              </Text>
              <TextInput
                value={assistantName}
                onChangeText={setAssistantName}
                placeholder="Ej. AIPA, Nova, Atlas..."
                placeholderTextColor={theme.colors.textMuted}
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.colors.bgCard,
                    borderColor: theme.colors.borderSubtle,
                    color: theme.colors.textPrimary,
                  },
                ]}
              />

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                Nivel de seguridad
              </Text>
              <OptionCard
                theme={theme}
                selected={profile === 'enterprise_safe'}
                title="Empresa Seguro (enterprise_safe)"
                description="Restringe integraciones, exige aprobaciones firmadas y oculta detalles en notificaciones."
                onPress={() => setProfile('enterprise_safe')}
              />
              <OptionCard
                theme={theme}
                selected={profile === 'personal'}
                title="Personal (personal)"
                description="Permite mas integraciones y notificaciones con detalles. No lo uses para datos corporativos."
                onPress={() => setProfile('personal')}
              />

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                Dispositivos Apple activos
              </Text>
              <View style={styles.deviceChipsRow}>
                {(
                  [
                    { id: 'iphone', label: 'iPhone' },
                    { id: 'ipad', label: 'iPad' },
                    { id: 'watch', label: 'Apple Watch' },
                  ] as const
                ).map((dev) => {
                  const active = targetDevices.includes(dev.id);
                  return (
                    <Pressable
                      key={dev.id}
                      onPress={() => handleToggleTargetDevice(dev.id)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: active }}
                      style={[
                        styles.deviceChip,
                        {
                          backgroundColor: active
                            ? theme.colors.activeChipBg
                            : theme.colors.bgCard,
                          borderColor: active
                            ? theme.colors.activeChipBorder
                            : theme.colors.borderSubtle,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.deviceChipText,
                          {
                            color: active
                              ? theme.colors.activeChipText
                              : theme.colors.textSecondary,
                          },
                        ]}
                      >
                        {active ? `[x] ${dev.label}` : `[ ] ${dev.label}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View
                style={[
                  styles.scopeBox,
                  {
                    backgroundColor: theme.colors.bgCard,
                    borderColor: theme.colors.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.scopeText, { color: theme.colors.textSecondary }]}>
                  Un perfil no aisla procesos del mismo usuario de macOS. No mezcles datos corporativos y personales con esta funcion todavia. Los agentes, trackers y notificaciones pueden enviar datos a sus proveedores. Para una separacion mas fuerte se necesitan controles del sistema y la autorizacion que corresponda.
                </Text>
              </View>
            </View>
          ) : null}

          {step === 2 ? (
            <View style={styles.section}>
              <Text style={[styles.stepTitle, { color: theme.colors.textPrimary }]}>
                2. Conectar Broker
              </Text>
              <Text style={[styles.stepHint, { color: theme.colors.textSecondary }]}>
                Pega tu URI `aipa://pair` generado en el Mac o introduce URL y token manualmente.
              </Text>
              <Text style={[styles.stepHint, { color: theme.colors.textSecondary }]}>
                Otra conexion necesita broker, puerto, credenciales, cuentas y workspaces separados. La configuracion actual no comprueba todos estos recursos ni separa automaticamente el bridge.
              </Text>

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                URI aipa://pair
              </Text>
              <TextInput
                value={pairingUri}
                onChangeText={setPairingUri}
                placeholder="aipa://pair?url=https://...&token=..."
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.colors.bgCard,
                    borderColor: theme.colors.borderSubtle,
                    color: theme.colors.textPrimary,
                  },
                ]}
              />
              <View style={styles.uriActionsRow}>
                <Pressable
                  onPress={() => {
                    void Clipboard.getStringAsync().then((text) => {
                      if (text?.trim()) {
                        applyUri(text.trim());
                      }
                    });
                  }}
                  style={[
                    styles.uriActionBtn,
                    {
                      backgroundColor: theme.colors.bgCard,
                      borderColor: theme.colors.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.uriActionText, { color: theme.colors.textPrimary }]}>
                    Pegar
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => applyUri(pairingUri)}
                  style={[
                    styles.uriActionBtn,
                    {
                      backgroundColor: theme.colors.accentPrimarySoft,
                      borderColor: theme.colors.accentPrimaryBorder,
                    },
                  ]}
                >
                  <Text style={[styles.uriActionText, { color: theme.colors.accentPrimary }]}>
                    Aplicar URI
                  </Text>
                </Pressable>
              </View>

              <Pressable
                onPress={() => setShowSetupGuide((prev) => !prev)}
                accessibilityRole="button"
                style={[
                  styles.guideToggle,
                  {
                    backgroundColor: theme.colors.bgCard,
                    borderColor: theme.colors.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.guideToggleText, { color: theme.colors.accentPrimary }]}>
                  {showSetupGuide
                    ? 'Ocultar guia de comandos para el Mac'
                    : '¿Como obtengo el URI? (ver comandos y prompt)'}
                </Text>
              </Pressable>

              {showSetupGuide ? (
                <View style={styles.guideBox}>
                  <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                    Proveedor de esta conexion
                  </Text>
                  <View style={styles.deviceChipsRow}>
                    {AGENT_PROVIDER_OPTIONS.map((opt) => {
                      const active = agentProvider === opt.id;
                      return (
                        <Pressable
                          key={opt.id}
                          onPress={() => setAgentProvider(opt.id)}
                          style={[
                            styles.providerChip,
                            {
                              backgroundColor: active
                                ? theme.colors.activeChipBg
                                : theme.colors.bgCard,
                              borderColor: active
                                ? theme.colors.activeChipBorder
                                : theme.colors.borderSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.providerChipText,
                              {
                                color: active
                                  ? theme.colors.activeChipText
                                  : theme.colors.textSecondary,
                              },
                            ]}
                          >
                            {opt.title}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <CopyCommandCard
                    theme={theme}
                    label="1. Configurar broker en el Mac"
                    value={getAgentProviderOption(agentProvider).setupCommand}
                    helper={getAgentProviderOption(agentProvider).setupHint}
                  />
                  <CopyCommandCard
                    theme={theme}
                    label="2. Exponer por HTTPS privado (Tailscale)"
                    value="tailscale serve --bg http://127.0.0.1:8765"
                  />
                  <CopyCommandCard
                    theme={theme}
                    label="3. Copiar URI al portapapeles"
                    value="cat ~/.aipa/pairing.uri | pbcopy"
                  />
                  <CopyCommandCard
                    theme={theme}
                    label="O pega este prompt en tu agente"
                    value={buildPairingAssistantPrompt({
                      assistantName: cleanName,
                      agentProvider,
                      profile,
                    })}
                  />
                </View>
              ) : null}

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                URL del Broker
              </Text>
              <TextInput
                value={brokerUrl}
                onChangeText={(value) => { clearAnchorCandidates(); setBrokerUrl(value); }}
                placeholder="https://tu-mac.ts.net"
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.colors.bgCard,
                    borderColor: theme.colors.borderSubtle,
                    color: theme.colors.textPrimary,
                  },
                ]}
              />

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                Token X-Aipa-Token
              </Text>
              <TextInput
                value={token}
                onChangeText={(value) => { clearAnchorCandidates(); setToken(value); }}
                placeholder="aipa_..."
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.colors.bgCard,
                    borderColor: theme.colors.borderSubtle,
                    color: theme.colors.textPrimary,
                  },
                ]}
              />
            </View>
          ) : null}

          {step === 3 ? (
            <OnboardingStepAnchorAndNext
              theme={theme}
              assistantName={cleanName}
              anchorSessionId={anchorSessionId}
              onSelectAnchor={setAnchorSessionId}
              anchorCandidates={anchorCandidates}
              workspaces={workspaces}
              newAnchorWorkspace={newAnchorWorkspace}
              onChangeNewAnchorWorkspace={setNewAnchorWorkspace}
              loadingAnchors={loadingAnchors}
              onRefreshAnchors={refreshPairedAnchors}
              sendToAnchorOnFinish={sendToAnchorOnFinish}
              onToggleSendToAnchor={setSendToAnchorOnFinish}
            />
          ) : null}

          {errorBanner ? (
            <View
              style={[
                styles.errorBox,
                {
                  backgroundColor: theme.colors.dangerBg,
                  borderColor: theme.colors.dangerBorder,
                },
              ]}
            >
              <Text style={[styles.errorText, { color: theme.colors.danger }]}>{errorBanner}</Text>
            </View>
          ) : null}
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: theme.colors.borderSubtle }]}>
          {step > 1 ? (
            <Pressable
              onPress={() => setStep((prev) => (prev > 1 ? ((prev - 1) as WizardStep) : prev))}
              style={[
                styles.footerBtnSecondary,
                {
                  backgroundColor: theme.colors.bgCard,
                  borderColor: theme.colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[styles.footerBtnText, { color: theme.colors.textPrimary }]}
                numberOfLines={1}
              >
                Atras
              </Text>
            </Pressable>
          ) : (
            <View style={styles.footerSpacer} />
          )}

          {step === 1 ? (
            <Pressable
              onPress={() => setStep(2)}
              style={[
                styles.footerBtnPrimary,
                { backgroundColor: theme.colors.activeChipBg, borderColor: theme.colors.activeChipBorder },
              ]}
            >
              <Text
                style={[styles.footerBtnText, { color: theme.colors.activeChipText }]}
                numberOfLines={1}
              >
                Siguiente
              </Text>
            </Pressable>
          ) : step === 2 ? (
            <Pressable
              onPress={handleSubmitVerification}
              disabled={isVerifying}
              style={[
                styles.footerBtnPrimary,
                {
                  backgroundColor: theme.colors.activeChipBg,
                  borderColor: theme.colors.activeChipBorder,
                  opacity: isVerifying ? 0.65 : 1,
                },
              ]}
            >
              {isVerifying ? (
                <ActivityIndicator color={theme.colors.activeChipText} />
              ) : (
                <Text
                  style={[styles.footerBtnText, { color: theme.colors.activeChipText }]}
                  numberOfLines={1}
                >
                  Probar y Conectar
                </Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void handleFinishStep3()}
              disabled={finishing}
              style={[
                styles.footerBtnPrimary,
                {
                  backgroundColor: theme.colors.activeChipBg,
                  borderColor: theme.colors.activeChipBorder,
                  opacity: finishing ? 0.65 : 1,
                },
              ]}
            >
              {finishing ? (
                <ActivityIndicator color={theme.colors.activeChipText} />
              ) : (
                <Text
                  style={[styles.footerBtnText, { color: theme.colors.activeChipText }]}
                  numberOfLines={1}
                >
                  Empezar
                </Text>
              )}
            </Pressable>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
};

interface OptionCardProps {
  theme: AppTheme;
  selected: boolean;
  title: string;
  description: string;
  onPress: () => void;
}

const OptionCard: React.FC<OptionCardProps> = ({
  theme,
  selected,
  title,
  description,
  onPress,
}) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="radio"
    accessibilityState={{ selected }}
    style={[
      styles.optionCard,
      {
        backgroundColor: selected ? theme.colors.accentPrimarySoft : theme.colors.bgCard,
        borderColor: selected ? theme.colors.accentPrimary : theme.colors.borderSubtle,
      },
    ]}
  >
    <Text style={[styles.optionTitle, { color: theme.colors.textPrimary }]}>{title}</Text>
    <Text style={[styles.optionDesc, { color: theme.colors.textSecondary }]}>{description}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 12,
  },
  headerTitleBox: {
    flex: 1,
    flexShrink: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  headerSub: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    minHeight: 44,
    minWidth: 72,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  content: {
    padding: 16,
    gap: 16,
  },
  section: {
    gap: 12,
  },
  stepTitle: {
    fontSize: 20,
    fontWeight: '700',
  },
  stepHint: {
    fontSize: 13,
    lineHeight: 19,
  },
  optionCard: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    minHeight: 64,
    gap: 4,
  },
  optionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  optionDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  uriActionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  uriActionBtn: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uriActionText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  guideToggle: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guideToggleText: {
    fontSize: 13,
    fontWeight: '700',
  },
  guideBox: {
    gap: 10,
  },
  providerChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerChipText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  errorBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  footerSpacer: {
    flex: 1,
  },
  footerBtnSecondary: {
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerBtnPrimary: {
    flex: 1.4,
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  deviceChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  deviceChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceChipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  scopeBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  scopeText: {
    fontSize: 12,
    lineHeight: 17,
  },
});
