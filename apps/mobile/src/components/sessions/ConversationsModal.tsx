import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type {
  AgentSession,
  AgentStatus,
  AipaBrokerClient,
  QuotaResponse,
  WorkspaceEntry,
} from '../../api/aipaClient';
import { useAppTheme } from '../../theme/useAppTheme';
import { AntigravityIcon, SearchIcon } from '../icons';
import { ModalCloseButton } from '../ui/ModalCloseButton';
import { AgentQuotaCard } from './AgentQuotaCard';
import { formatProviderName, resolveSelectedAgent } from './agentChoice';
import { SessionActionsModal } from './SessionActionsModal';
import { SessionCard } from './SessionCard';
import {
  computeSessionFilterCounts,
  filterAndOrderSessions,
  type SessionScopeFilter,
  type SessionStatusFilter,
} from './sessionOrdering';

interface Props {
  visible: boolean;
  client?: AipaBrokerClient | null;
  sessions: AgentSession[];
  workspaces?: WorkspaceEntry[];
  sessionModels?: Record<string, string>;
  anchorSessionId: string | null;
  pinnedSessionIds: string[];
  refreshing: boolean;
  busy: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onSelectSession: (session: AgentSession) => void;
  onOpenSessionById?: (sessionId: string) => void;
  onSelectModel?: (sessionId: string, modelId: string) => void;
  onTogglePin: (sessionId: string) => void;
  onSetAnchor: (sessionId: string | null) => void;
  onCreateSession: (workspace: string, prompt: string, agent?: string) => Promise<void>;
  /** Agents enabled on the broker; a picker is shown when there is more than one. */
  agents?: AgentStatus[];
}

export const ConversationsModal: React.FC<Props> = ({
  visible,
  client = null,
  sessions,
  workspaces = [],
  sessionModels = {},
  anchorSessionId,
  pinnedSessionIds,
  refreshing,
  busy,
  onClose,
  onRefresh,
  onSelectSession,
  onOpenSessionById,
  onSelectModel,
  onTogglePin,
  onSetAnchor,
  onCreateSession,
  agents = [],
}) => {
  const appTheme = useAppTheme();
  const [scope, setScope] = useState<SessionScopeFilter>('primary');
  const [filter, setFilter] = useState<SessionStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [workspaceInput, setWorkspaceInput] = useState('');
  const [promptInput, setPromptInput] = useState('');
  const [agentChoice, setAgentChoice] = useState<string | null>(null);
  const selectedAgent = resolveSelectedAgent(agents, agentChoice);
  const [agentWorkspaces, setAgentWorkspaces] = useState<WorkspaceEntry[]>([]);
  const [actionsSession, setActionsSession] = useState<AgentSession | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [quota, setQuota] = useState<QuotaResponse | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);

  useEffect(() => {
    setWorkspaceInput('');
  }, [selectedAgent]);

  useEffect(() => {
    if (!composerOpen) return;
    let active = true;
    if (!client) {
      setAgentWorkspaces(agents.length < 2 ? workspaces : []);
      return () => {
        active = false;
      };
    }
    setAgentWorkspaces([]);
    void client
      .listWorkspaces(selectedAgent)
      .then((items) => {
        if (active) setAgentWorkspaces(items);
      })
      .catch(() => {
        if (active) {
          setAgentWorkspaces([]);
          setActionToast('No se pudieron cargar los workspaces permitidos.');
        }
      });
    return () => {
      active = false;
    };
  }, [agents.length, client, composerOpen, selectedAgent, workspaces]);

  const loadQuota = useCallback(async () => {
    if (!client) return;
    setQuotaLoading(true);
    try {
      const next = await client.getQuota();
      setQuota(next);
    } catch {
      // Quota is optional per provider.
    } finally {
      setQuotaLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (visible) {
      void loadQuota();
    } else {
      setActionsSession(null);
    }
  }, [visible, loadQuota]);

  useEffect(() => {
    if (!actionToast) return;
    const t = setTimeout(() => setActionToast(null), 3200);
    return () => clearTimeout(t);
  }, [actionToast]);

  const counts = useMemo(
    () => computeSessionFilterCounts(sessions, scope, pinnedSessionIds, anchorSessionId),
    [sessions, scope, pinnedSessionIds, anchorSessionId],
  );

  const filtered = useMemo(
    () =>
      filterAndOrderSessions(sessions, {
        scope,
        filter,
        pinnedIds: pinnedSessionIds,
        anchorSessionId,
        searchQuery,
      }),
    [sessions, scope, filter, pinnedSessionIds, anchorSessionId, searchQuery],
  );

  const pinnedSet = useMemo(() => new Set(pinnedSessionIds), [pinnedSessionIds]);

  const handleCreate = async () => {
    const prompt = promptInput.trim();
    if (!prompt) return;
    const defaultWs = agentWorkspaces[0]?.path;
    if (!workspaceInput.trim() && !defaultWs) {
      setActionToast('No hay workspaces permitidos para este agente.');
      return;
    }
    await onCreateSession(workspaceInput.trim() || defaultWs, prompt, selectedAgent);
    setPromptInput('');
    setComposerOpen(false);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[s.safe, { backgroundColor: appTheme.colors.bgModal }]}>
        <View style={[s.header, { borderBottomColor: appTheme.colors.borderSubtle }]}>
          <View style={s.headerLeft}>
            <AntigravityIcon
              size={24}
              color={counts.active > 0 ? appTheme.colors.accentWarm : appTheme.colors.accentPrimary}
            />
            <View style={s.headerCopy}>
              <Text style={[s.title, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
                Sesiones de Agente
              </Text>
              <Text style={[s.subtitle, { color: appTheme.colors.textSecondary }]} numberOfLines={1}>
                {counts.primary} principales · {counts.subagents} subagentes · {counts.active} activas
              </Text>
            </View>
          </View>
          <ModalCloseButton onPress={onClose} label="Cerrar sesiones" />
        </View>

        <View style={s.searchRow}>
          <View
            style={[
              s.searchBox,
              { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderSubtle },
            ]}
          >
            <SearchIcon size={15} color={appTheme.colors.textMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Buscar sesion o workspace..."
              placeholderTextColor={appTheme.colors.textMuted}
              style={[s.searchInput, { color: appTheme.colors.textPrimary }]}
            />
          </View>

          <Pressable
            onPress={() => setComposerOpen((v) => !v)}
            style={[
              s.newBtn,
              {
                backgroundColor: appTheme.colors.accentPrimarySoft,
                borderColor: appTheme.colors.accentPrimaryBorder,
              },
            ]}
          >
            <Text style={[s.newBtnText, { color: appTheme.colors.accentPrimary }]}>
              {composerOpen ? 'Cerrar' : '+ Nueva'}
            </Text>
          </Pressable>
        </View>

        <View style={s.chipsWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipsRow}>
            {(
              [
                ['primary', `Principales (${counts.primary})`],
                ['subagents', `Subagentes (${counts.subagents})`],
                ['all', `Todas (${counts.all})`],
              ] as Array<[SessionScopeFilter, string]>
            ).map(([key, label]) => {
              const selected = scope === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setScope(key)}
                  style={[
                    s.chip,
                    {
                      backgroundColor: selected
                        ? appTheme.colors.activeChipBg
                        : appTheme.colors.bgCard,
                      borderColor: selected
                        ? appTheme.colors.activeChipBorder
                        : appTheme.colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      s.chipText,
                      {
                        color: selected
                          ? appTheme.colors.activeChipText
                          : appTheme.colors.textSecondary,
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={s.statusChipsWrap}>
            {(
              [
                ['all', 'Todo'],
                ['pinned', counts.pinned > 0 ? `Fijadas (${counts.pinned})` : 'Fijadas'],
                ['active', counts.active > 0 ? `Activas (${counts.active})` : 'Activas'],
                ['waiting', counts.waiting > 0 ? `Permisos (${counts.waiting})` : 'Permisos'],
                ['archived', counts.archived > 0 ? `Archivo (${counts.archived})` : 'Archivo'],
              ] as Array<[SessionStatusFilter, string]>
            ).map(([key, label]) => {
              const selected = filter === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setFilter(key)}
                  style={[
                    s.chip,
                    {
                      backgroundColor: selected
                        ? appTheme.colors.accentWarmSoft
                        : appTheme.colors.bgCard,
                      borderColor: selected
                        ? appTheme.colors.accentWarmBorder
                        : appTheme.colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      s.chipText,
                      {
                        color: selected
                          ? appTheme.colors.accentWarm
                          : appTheme.colors.textSecondary,
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <ScrollView
          contentContainerStyle={s.scroll}
          refreshControl={
          <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                onRefresh();
                void loadQuota();
              }}
              tintColor={appTheme.colors.accentPrimary}
            />
          }
        >
          <AgentQuotaCard quota={quota} loading={quotaLoading} onRefresh={() => void loadQuota()} />

          {actionToast ? (
            <View
              style={[
                s.toastBanner,
                {
                  backgroundColor: appTheme.colors.accentPrimarySoft,
                  borderColor: appTheme.colors.accentPrimaryBorder,
                },
              ]}
            >
              <Text style={[s.toastText, { color: appTheme.colors.accentPrimary }]}>
                {actionToast}
              </Text>
            </View>
          ) : null}

          {composerOpen ? (
            <View
              style={[
                s.composerCard,
                {
                  backgroundColor: appTheme.colors.bgCard,
                  borderColor: appTheme.colors.accentPrimaryBorder,
                },
              ]}
            >
              <Text style={[s.cardTitle, { color: appTheme.colors.textPrimary }]}>
                Iniciar nueva sesion
              </Text>
              {selectedAgent ? (
                <View style={s.agentRow} accessibilityRole="radiogroup">
                  {agents.map((agent) => {
                    const active = selectedAgent === agent.id;
                    return (
                      <Pressable
                        key={agent.id}
                        disabled={!agent.connected}
                        onPress={() => setAgentChoice(agent.id)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active, disabled: !agent.connected }}
                        accessibilityLabel={`Agente ${formatProviderName(agent.id)}${
                          agent.connected ? '' : ', sin conexion'
                        }`}
                        style={[
                          s.chip,
                          {
                            opacity: agent.connected ? 1 : 0.45,
                            backgroundColor: active
                              ? appTheme.colors.activeChipBg
                              : appTheme.colors.bgElevated,
                            borderColor: active
                              ? appTheme.colors.activeChipBorder
                              : appTheme.colors.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            s.chipText,
                            {
                              color: active
                                ? appTheme.colors.activeChipText
                                : appTheme.colors.textSecondary,
                            },
                          ]}
                        >
                          {formatProviderName(agent.id)}
                          {agent.connected ? '' : ' · sin conexion'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              {agentWorkspaces.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={s.chipsRow}
                >
                  {agentWorkspaces.slice(0, 12).map((ws) => {
                    const active = workspaceInput === ws.path;
                    return (
                      <Pressable
                        key={ws.path}
                        onPress={() => setWorkspaceInput(ws.path)}
                        style={[
                          s.chip,
                          {
                            backgroundColor: active
                              ? appTheme.colors.activeChipBg
                              : appTheme.colors.bgElevated,
                            borderColor: active
                              ? appTheme.colors.activeChipBorder
                              : appTheme.colors.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            s.chipText,
                            {
                              color: active
                                ? appTheme.colors.activeChipText
                                : appTheme.colors.textSecondary,
                            },
                          ]}
                        >
                          {ws.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
              <TextInput
                value={workspaceInput}
                onChangeText={setWorkspaceInput}
                placeholder={agentWorkspaces[0]?.path || '/ruta/al/repositorio'}
                placeholderTextColor={appTheme.colors.textMuted}
                autoCapitalize="none"
                style={[
                  s.input,
                  {
                    backgroundColor: appTheme.colors.bgElevated,
                    borderColor: appTheme.colors.borderSubtle,
                    color: appTheme.colors.textPrimary,
                  },
                ]}
              />
              <TextInput
                value={promptInput}
                onChangeText={setPromptInput}
                placeholder="Describe la tarea para el agente..."
                placeholderTextColor={appTheme.colors.textMuted}
                multiline
                style={[
                  s.input,
                  s.multiInput,
                  {
                    backgroundColor: appTheme.colors.bgElevated,
                    borderColor: appTheme.colors.borderSubtle,
                    color: appTheme.colors.textPrimary,
                  },
                ]}
              />
              <Pressable
                onPress={() => void handleCreate()}
                disabled={busy || !promptInput.trim()}
                style={[
                  s.createBtn,
                  {
                    backgroundColor: appTheme.colors.accentPrimary,
                    opacity: busy || !promptInput.trim() ? 0.5 : 1,
                  },
                ]}
              >
                <Text style={[s.createBtnText, { color: appTheme.planet.badgeTextColor }]}>
                  Lanzar Sesion
                </Text>
              </Pressable>
            </View>
          ) : null}

          {filtered.length === 0 ? (
            <View
              style={[
                s.emptyCard,
                { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderSubtle },
              ]}
            >
              <Text style={[s.emptyText, { color: appTheme.colors.textSecondary }]}>
                No hay sesiones en este filtro.
              </Text>
            </View>
          ) : (
            filtered.map((item) => {
              const isAnchor = item.id === anchorSessionId;
              const isPinned = pinnedSet.has(item.id) || Boolean(item.pinned);
              const modelId = sessionModels[item.id] || item.model || 'hydrogen';

              return (
                <SessionCard
                  key={item.id}
                  item={item}
                  isAnchor={isAnchor}
                  isPinned={isPinned}
                  selectedModel={modelId}
                  onSelect={() => onSelectSession(item)}
                  onTogglePin={() => {
                    onTogglePin(item.id);
                    if (client) {
                      void client
                        .updateSessionAnnotations(item.id, { pinned: !isPinned })
                        .catch(() => {});
                    }
                  }}
                  onToggleAnchor={() => onSetAnchor(isAnchor ? null : item.id)}
                  onSelectModel={(nextModel) => onSelectModel?.(item.id, nextModel)}
                  onOpenActions={() => setActionsSession(item)}
                />
              );
            })
          )}
        </ScrollView>

        <SessionActionsModal
          visible={Boolean(actionsSession)}
          session={actionsSession}
          client={client}
          isPinned={Boolean(
            actionsSession && (pinnedSet.has(actionsSession.id) || actionsSession.pinned),
          )}
          isAnchor={Boolean(actionsSession && actionsSession.id === anchorSessionId)}
          onTogglePin={onTogglePin}
          onSetAnchor={onSetAnchor}
          onClose={() => setActionsSession(null)}
          onUpdated={(notice, openSessionId) => {
            setActionToast(notice);
            onRefresh();
            if (openSessionId && onOpenSessionById) {
              onClose();
              onOpenSessionById(openSessionId);
            }
          }}
        />
      </SafeAreaView>
    </Modal>
  );
};

const s = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  headerLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { fontSize: 18, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 2 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 8,
  },
  searchBox: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13.5, paddingVertical: 6 },
  chipsWrap: { paddingVertical: 8, gap: 6 },
  chipsRow: { paddingHorizontal: 16, gap: 6 },
  statusChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    gap: 6,
  },
  chip: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: { fontSize: 12, fontWeight: '600' },
  newBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newBtnText: { fontSize: 12.5, fontWeight: '700' },
  scroll: { paddingHorizontal: 16, paddingBottom: 40, gap: 10 },
  toastBanner: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  toastText: { fontSize: 12.5, fontWeight: '700' },
  composerCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  cardTitle: { fontSize: 14.5, fontWeight: '700' },
  agentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13.5 },
  multiInput: { minHeight: 74, textAlignVertical: 'top' },
  createBtn: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  createBtnText: { fontSize: 14, fontWeight: '700' },
  emptyCard: { borderRadius: 16, borderWidth: 1, padding: 20, alignItems: 'center' },
  emptyText: { fontSize: 13.5 },
});
