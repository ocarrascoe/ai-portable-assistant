import React, { useEffect, useState } from 'react';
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
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  createAipaClient,
  type AgentProvider,
  type AgentSession,
  type SecurityProfile,
  type TrackerProvider,
  type WorkspaceEntry,
} from '../../api/aipaClient';
import {
  buildCustomizationPrompt,
  type RepoWorkflowMode,
  type VisibilityScope,
} from '../../extensions/registry';
import {
  DEFAULT_TARGET_DEVICES,
  parseAipaPairingUri,
  useProfileStore,
  type CandidateProfileInput,
  type TargetDevice,
} from '../../store/useProfileStore';
import type { AppTheme } from '../../theme/themes';
import {
  CREATE_ANCHOR_SENTINEL,
  OnboardingStepAnchorAndNext,
} from './OnboardingStepAnchorAndNext';

interface OnboardingWizardModalProps {
  visible: boolean;
  theme: AppTheme;
  initialPairingUri?: string | null;
  canDismiss: boolean;
  onClose: () => void;
  onPaired?: () => void;
  onOpenSession?: (session: AgentSession) => void;
}

type WizardStep = 1 | 2 | 3 | 4 | 5;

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
  const [label, setLabel] = useState('Mi Asistente');
  const [profile, setProfile] = useState<SecurityProfile>('enterprise_safe');
  const [agentProvider, setAgentProvider] = useState<AgentProvider>('copilot');
  const [trackerProvider, setTrackerProvider] = useState<TrackerProvider>('jira');
  const [pairingUri, setPairingUri] = useState('');
  const [brokerUrl, setBrokerUrl] = useState('');
  const [token, setToken] = useState('');
  const [pairingCode, setPairingCode] = useState<string | undefined>(undefined);
  const [pairedProfileId, setPairedProfileId] = useState<string | null>(null);
  const [anchorSessionId, setAnchorSessionId] = useState<string | null>(null);
  const [anchorCandidates, setAnchorCandidates] = useState<AgentSession[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceEntry[]>([]);
  const [newAnchorWorkspace, setNewAnchorWorkspace] = useState('');
  const [repoWorkflow, setRepoWorkflow] = useState<RepoWorkflowMode>('keep_fork_branch');
  const [visibility, setVisibility] = useState<VisibilityScope>('ask');
  const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>('interview');
  const [customGoal, setCustomGoal] = useState('');
  const [sendToAnchorOnFinish, setSendToAnchorOnFinish] = useState(true);
  const [finishing, setFinishing] = useState(false);
  const [loadingAnchors, setLoadingAnchors] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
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
      setLabel('Mi Asistente');
      setProfile('enterprise_safe');
      setAgentProvider('copilot');
      setTrackerProvider('jira');
      setPairingUri('');
      setBrokerUrl('');
      setToken('');
      setAnchorSessionId(null);
      setAnchorCandidates([]);
      setWorkspaces([]);
      setNewAnchorWorkspace('');
      setRepoWorkflow('keep_fork_branch');
      setVisibility('ask');
      setSelectedIdeaId('interview');
      setCustomGoal('');
      setSendToAnchorOnFinish(true);
    }
  }, [visible, initialPairingUri, clearVerificationError]);

  const loadAnchorCandidates = async (targetUrl: string, targetToken: string) => {
    const cleanUrl = targetUrl.trim().replace(/\/+$/, '');
    const cleanToken = targetToken.trim();
    if (!cleanUrl || !cleanToken) return;
    setLoadingAnchors(true);
    setLocalError(null);
    try {
      const client = createAipaClient(cleanUrl, cleanToken);
      const [list, wsList] = await Promise.all([
        client.listSessions(),
        client.listWorkspaces().catch(() => []),
      ]);
      const primary = list.filter((item) => !item.is_subagent);
      const pool = primary.length > 0 ? primary : list;
      setAnchorCandidates(pool.slice(0, 8));
      setWorkspaces(wsList);
      setNewAnchorWorkspace((prev) => prev || wsList[0]?.path || pool[0]?.workspace || '');
      setAnchorSessionId((prev) => prev || pool[0]?.id || CREATE_ANCHOR_SENTINEL);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'No se pudieron consultar las sesiones.',
      );
    } finally {
      setLoadingAnchors(false);
    }
  };

  const applyUri = (raw: string) => {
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
    setStep(4);
    void loadAnchorCandidates(parsed.data.url, parsed.data.token);
  };

  const handleSelectProfile = (nextProfile: SecurityProfile) => {
    setProfile(nextProfile);
    if (nextProfile === 'enterprise_safe' && trackerProvider === 'notion') {
      setTrackerProvider('jira');
    }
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
      label: label.trim() || (profile === 'enterprise_safe' ? 'Trabajo' : 'Personal'),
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
      if (anchorCandidates.length === 0) {
        void loadAnchorCandidates(brokerUrl, token);
      }
      setStep(5);
    }
  };

  const handleFinishStep5 = async () => {
    setLocalError(null);
    setFinishing(true);
    try {
      const client = createAipaClient(brokerUrl.trim(), token.trim());
      const cleanName = assistantName.trim() || 'AIPA';
      const promptText = sendToAnchorOnFinish
        ? buildCustomizationPrompt({
            assistantName: cleanName,
            profile,
            agentProvider,
            trackerProvider,
            goal: customGoal.trim() || undefined,
            repoWorkflow,
            visibility,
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
        if (pairedProfileId) setProfileAnchorSession(pairedProfileId, created.id);
        openedSession = created;
      } else if (anchorSessionId) {
        if (pairedProfileId) setProfileAnchorSession(pairedProfileId, anchorSessionId);
        if (promptText) {
          await client.sendMessage(anchorSessionId, promptText);
        }
        openedSession = anchorCandidates.find((c) => c.id === anchorSessionId) ?? null;
      } else if (promptText) {
        const wsPath = newAnchorWorkspace.trim() || workspaces[0]?.path;
        if (wsPath) {
          const created = await client.createSession({
            workspace: wsPath,
            title: `Asistente ${cleanName}`,
            initial_prompt: promptText,
          });
          if (pairedProfileId) setProfileAnchorSession(pairedProfileId, created.id);
          openedSession = created;
        }
      }

      onPaired?.();
      onClose();
      if (openedSession && sendToAnchorOnFinish && onOpenSession) {
        onOpenSession(openedSession);
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'No se pudo enviar la configuracion inicial.',
      );
    } finally {
      setFinishing(false);
    }
  };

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
              Configurar {assistantName.trim() || 'AIPA'}
            </Text>
            <Text style={[styles.headerSub, { color: theme.colors.textSecondary }]} numberOfLines={1}>
              AI Portable Assistant · Paso {step} de 5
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
                1. Tu Asistente y Perfil
              </Text>
              <Text style={[styles.stepHint, { color: theme.colors.textSecondary }]}>
                Ponle nombre a tu asistente y elige el nivel de seguridad. Empresa Seguro bloquea integraciones personales.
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
                Dispositivos Apple activos en este perfil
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
                  Soporte actual: iPhone, iPad y Apple Watch · Agentes: GitHub Copilot y Antigravity. Android, Codex CLI y Claude Code estan en ROADMAP.md.
                </Text>
              </View>

              <OptionCard
                theme={theme}
                selected={profile === 'enterprise_safe'}
                title="Empresa Seguro (enterprise_safe)"
                description="Solo Agentes, Trackers corporativos (Jira/Local), Aprobaciones y Consola."
                onPress={() => handleSelectProfile('enterprise_safe')}
              />
              <OptionCard
                theme={theme}
                selected={profile === 'personal'}
                title="Personal (personal)"
                description="Habilita flujos personales, Notion, notas rapidas y voz ampliada."
                onPress={() => handleSelectProfile('personal')}
              />
            </View>
          ) : null}

          {step === 2 ? (
            <View style={styles.section}>
              <Text style={[styles.stepTitle, { color: theme.colors.textPrimary }]}>
                2. Agente de Codigo
              </Text>
              <Text style={[styles.stepHint, { color: theme.colors.textSecondary }]}>
                Selecciona el proveedor configurado en tu broker Rust.
              </Text>

              <OptionCard
                theme={theme}
                selected={agentProvider === 'copilot'}
                title="GitHub Copilot"
                description="Puente oficial via AIPA Copilot Bridge en VS Code."
                onPress={() => setAgentProvider('copilot')}
              />
              <OptionCard
                theme={theme}
                selected={agentProvider === 'antigravity'}
                title="Antigravity"
                description="Sesiones locales del daemon Antigravity."
                onPress={() => setAgentProvider('antigravity')}
              />
              <Text style={[styles.stepHint, { color: theme.colors.textMuted }]}>
                Nota: actualmente estan soportados GitHub Copilot y Antigravity. OpenAI Codex CLI y Claude Code figuran en el roadmap.
              </Text>
            </View>
          ) : null}

          {step === 3 ? (
            <View style={styles.section}>
              <Text style={[styles.stepTitle, { color: theme.colors.textPrimary }]}>
                3. Tracker de Tareas
              </Text>
              <Text style={[styles.stepHint, { color: theme.colors.textSecondary }]}>
                Elige donde residen tus roadmaps o tickets para despachar desde el movil o reloj.
              </Text>

              <OptionCard
                theme={theme}
                selected={trackerProvider === 'jira'}
                title="Jira"
                description="Issues corporativos via Jira REST API."
                onPress={() => setTrackerProvider('jira')}
              />
              {profile === 'personal' ? (
                <OptionCard
                  theme={theme}
                  selected={trackerProvider === 'notion'}
                  title="Notion"
                  description="Bases de datos de Notion (solo perfil personal)."
                  onPress={() => setTrackerProvider('notion')}
                />
              ) : null}
              <OptionCard
                theme={theme}
                selected={trackerProvider === 'local_markdown'}
                title="Local Markdown"
                description="Lee y actualiza ROADMAP.md directamente en el workspace."
                onPress={() => setTrackerProvider('local_markdown')}
              />
              <OptionCard
                theme={theme}
                selected={trackerProvider === 'none'}
                title="Ninguno"
                description="Ocultar pestana de tareas y usar solo sesiones de agente."
                onPress={() => setTrackerProvider('none')}
              />
            </View>
          ) : null}

          {step === 4 ? (
            <View style={styles.section}>
              <Text style={[styles.stepTitle, { color: theme.colors.textPrimary }]}>
                4. Vinculacion y Prueba en Vivo
              </Text>
              <Text style={[styles.stepHint, { color: theme.colors.textSecondary }]}>
                Pega el URI generado por `aipa-setup` o introduce URL y token manualmente.
              </Text>

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                Pegar URI aipa://pair (opcional)
              </Text>
              <View style={styles.uriRow}>
                <TextInput
                  value={pairingUri}
                  onChangeText={setPairingUri}
                  placeholder="aipa://pair?url=https://...&token=..."
                  placeholderTextColor={theme.colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.input,
                    styles.uriInput,
                    {
                      backgroundColor: theme.colors.bgCard,
                      borderColor: theme.colors.borderSubtle,
                      color: theme.colors.textPrimary,
                    },
                  ]}
                />
                <Pressable
                  onPress={() => applyUri(pairingUri)}
                  style={[
                    styles.parseBtn,
                    {
                      backgroundColor: theme.colors.accentPrimarySoft,
                      borderColor: theme.colors.accentPrimaryBorder,
                    },
                  ]}
                >
                  <Text style={[styles.parseBtnText, { color: theme.colors.accentPrimary }]}>
                    Aplicar
                  </Text>
                </Pressable>
              </View>

              <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                Nombre del perfil
              </Text>
              <TextInput
                value={label}
                onChangeText={setLabel}
                placeholder="Ej. Mac Trabajo"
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
                URL del Broker
              </Text>
              <TextInput
                value={brokerUrl}
                onChangeText={setBrokerUrl}
                placeholder="https://192.168.1.50:8765"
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
                onChangeText={setToken}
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

              <View style={styles.anchorHeaderRow}>
                <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }]}>
                  Chat principal (opcional)
                </Text>
                <Pressable
                  onPress={() => void loadAnchorCandidates(brokerUrl, token)}
                  disabled={loadingAnchors || !brokerUrl.trim() || !token.trim()}
                  style={[
                    styles.detectBtn,
                    {
                      backgroundColor: theme.colors.accentPrimarySoft,
                      borderColor: theme.colors.accentPrimaryBorder,
                      opacity: loadingAnchors || !brokerUrl.trim() || !token.trim() ? 0.55 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.detectBtnText, { color: theme.colors.accentPrimary }]}>
                    {loadingAnchors ? 'Buscando...' : 'Detectar sesiones'}
                  </Text>
                </Pressable>
              </View>

              {anchorCandidates.length > 0 ? (
                <View style={styles.anchorList}>
                  {anchorCandidates.map((item) => {
                    const selected = anchorSessionId === item.id;
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => setAnchorSessionId(item.id)}
                        style={[
                          styles.anchorItem,
                          {
                            backgroundColor: selected
                              ? theme.colors.activeChipBg
                              : theme.colors.bgCard,
                            borderColor: selected
                              ? theme.colors.activeChipBorder
                              : theme.colors.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.anchorTitle,
                            {
                              color: selected
                                ? theme.colors.activeChipText
                                : theme.colors.textPrimary,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                        <Text
                          style={[
                            styles.anchorSub,
                            {
                              color: selected
                                ? theme.colors.activeChipText
                                : theme.colors.textSecondary,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {item.workspace.split('/').pop()}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text style={[styles.stepHint, { color: theme.colors.textMuted }]}>
                  Opcional: podras personalizar modulos, visibilidad publica/privada y primer chat al continuar.
                </Text>
              )}
            </View>
          ) : null}

          {step === 5 ? (
            <OnboardingStepAnchorAndNext
              theme={theme}
              profile={profile}
              anchorSessionId={anchorSessionId}
              onSelectAnchor={setAnchorSessionId}
              anchorCandidates={anchorCandidates}
              workspaces={workspaces}
              newAnchorWorkspace={newAnchorWorkspace}
              onChangeNewAnchorWorkspace={setNewAnchorWorkspace}
              loadingAnchors={loadingAnchors}
              onRefreshAnchors={() => void loadAnchorCandidates(brokerUrl, token)}
              repoWorkflow={repoWorkflow}
              onSelectRepoWorkflow={(mode) => {
                setRepoWorkflow(mode);
                if (mode === 'keep_fork_branch') setVisibility('public');
                else if (mode === 'detach_own_repo') setVisibility('private');
              }}
              visibility={visibility}
              onSelectVisibility={setVisibility}
              selectedIdeaId={selectedIdeaId}
              onSelectIdea={(id, goalPrompt) => {
                setSelectedIdeaId(id);
                setCustomGoal(goalPrompt);
              }}
              customGoal={customGoal}
              onChangeCustomGoal={setCustomGoal}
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
              <Text style={[styles.footerBtnText, { color: theme.colors.textPrimary }]}>Atras</Text>
            </Pressable>
          ) : (
            <View style={styles.footerSpacer} />
          )}

          {step < 4 ? (
            <Pressable
              onPress={() => setStep((prev) => (prev < 4 ? ((prev + 1) as WizardStep) : prev))}
              style={[
                styles.footerBtnPrimary,
                { backgroundColor: theme.colors.activeChipBg, borderColor: theme.colors.activeChipBorder },
              ]}
            >
              <Text style={[styles.footerBtnText, { color: theme.colors.activeChipText }]}>
                Siguiente
              </Text>
            </Pressable>
          ) : step === 4 ? (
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
                <Text style={[styles.footerBtnText, { color: theme.colors.activeChipText }]}>
                  Probar y Continuar
                </Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void handleFinishStep5()}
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
                <Text style={[styles.footerBtnText, { color: theme.colors.activeChipText }]}>
                  {sendToAnchorOnFinish ? 'Enviar al Principal y Empezar' : 'Finalizar'}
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
    minHeight: 68,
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
  uriRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  uriInput: {
    flex: 1,
  },
  input: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  parseBtn: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  parseBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  anchorHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    gap: 8,
  },
  detectBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detectBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  anchorList: {
    gap: 8,
  },
  anchorItem: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  anchorTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  anchorSub: {
    fontSize: 11.5,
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
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerBtnPrimary: {
    flex: 1.4,
    minHeight: 46,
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
