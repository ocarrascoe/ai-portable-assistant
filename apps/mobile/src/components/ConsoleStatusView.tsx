import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CapabilitiesResponse } from '../api/aipaClient';
import {
  resolveAvailableCustomizationIdeas,
  type RepoWorkflowMode,
  type VisibilityScope,
} from '../extensions/registry';
import { resolveAssistantName, type SavedProfile } from '../store/useProfileStore';
import { THEME_LIST, type AppTheme, type ThemeId } from '../theme/themes';

interface ConsoleStatusViewProps {
  theme: AppTheme;
  profiles: SavedProfile[];
  activeProfile: SavedProfile | null;
  capabilities: CapabilitiesResponse | null;
  watchStatusText: string;
  busy?: boolean;
  defaultWorkspace?: string;
  onSelectProfile: (id: string) => void;
  onRemoveProfile: (id: string) => void;
  onRenameAssistant?: (profileId: string, assistantName: string) => void;
  onOpenWizard: () => void;
  onSelectTheme: (themeId: ThemeId) => void;
  onSyncWatch: () => void;
  onOpenNetworkHealth?: () => void;
  onStartCustomization: (
    workspace: string,
    goal?: string,
    repoWorkflow?: RepoWorkflowMode,
    visibility?: VisibilityScope,
  ) => Promise<void>;
}

export const ConsoleStatusView: React.FC<ConsoleStatusViewProps> = ({
  theme,
  profiles,
  activeProfile,
  capabilities,
  watchStatusText,
  busy = false,
  defaultWorkspace = '',
  onSelectProfile,
  onRemoveProfile,
  onRenameAssistant,
  onOpenWizard,
  onSelectTheme,
  onSyncWatch,
  onOpenNetworkHealth,
  onStartCustomization,
}) => {
  const [workspaceOverride, setWorkspaceOverride] = useState<string | null>(null);
  const [goalText, setGoalText] = useState('');
  const [repoWorkflow, setRepoWorkflow] = useState<RepoWorkflowMode>('keep_fork_branch');
  const [visibility, setVisibility] = useState<VisibilityScope>('ask');
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [customizeHint, setCustomizeHint] = useState<string | null>(null);
  const ideas = resolveAvailableCustomizationIdeas(
    capabilities?.profile ?? activeProfile?.profile ?? 'enterprise_safe',
  );

  const effectiveWorkspace = workspaceOverride ?? defaultWorkspace;
  const effectiveAssistantName = nameDraft ?? resolveAssistantName(activeProfile);

  const handleCustomizePress = async () => {
    const cleanWs = effectiveWorkspace.trim();
    if (!cleanWs) {
      setCustomizeHint('Indica la ruta del workspace permitido en el broker para iniciar.');
      return;
    }
    setCustomizeHint(null);
    const cleanGoal = goalText.trim();
    setGoalText('');
    await onStartCustomization(cleanWs, cleanGoal || undefined, repoWorkflow, visibility);
  };

  return (
    <View style={styles.container}>
    <View style={styles.rowBetween}>
      <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}>
        Perfiles y Consola
      </Text>
      <Pressable
        onPress={onOpenWizard}
        style={[
          styles.addBtn,
          {
            backgroundColor: theme.colors.activeChipBg,
            borderColor: theme.colors.activeChipBorder,
          },
        ]}
      >
        <Text style={[styles.addBtnText, { color: theme.colors.activeChipText }]}>
          Anadir perfil
        </Text>
      </Pressable>
    </View>

    {profiles.map((prof) => {
      const isActive = prof.id === activeProfile?.id;
      return (
        <View
          key={prof.id}
          style={[
            styles.card,
            {
              backgroundColor: isActive ? theme.colors.accentPrimarySoft : theme.colors.bgCard,
              borderColor: isActive ? theme.colors.accentPrimary : theme.colors.borderSubtle,
            },
          ]}
        >
          <View style={styles.rowBetween}>
            <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
              {prof.label}
            </Text>
            <Text style={[styles.badgeText, { color: theme.colors.accentWarm }]}>
              {prof.profile}
            </Text>
          </View>
          <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]} numberOfLines={1}>
            {prof.brokerUrl}
          </Text>
          <Text style={[styles.mutedText, { color: theme.colors.textMuted }]}>
            Agente: {prof.agentProvider} · Tracker: {prof.trackerProvider}
          </Text>

          <View style={styles.actionsRow}>
            {!isActive ? (
              <Pressable
                onPress={() => onSelectProfile(prof.id)}
                style={[
                  styles.smallBtn,
                  {
                    backgroundColor: theme.colors.bgElevated,
                    borderColor: theme.colors.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.smallBtnText, { color: theme.colors.textPrimary }]}>
                  Activar
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => onRemoveProfile(prof.id)}
              style={[
                styles.smallBtn,
                {
                  backgroundColor: theme.colors.dangerBg,
                  borderColor: theme.colors.dangerBorder,
                },
              ]}
            >
              <Text style={[styles.smallBtnText, { color: theme.colors.danger }]}>Eliminar</Text>
            </Pressable>
          </View>
        </View>
      );
    })}

    {capabilities ? (
      <View
        style={[
          styles.card,
          { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
        ]}
      >
        <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
          Capacidades del Broker
        </Text>
        <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
          Perfil activo: {capabilities.profile} · Agente conectado:{' '}
          {capabilities.agent_connected ? 'si' : 'no'}
        </Text>
        <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
          Voz local: {capabilities.features.voice ? 'activa' : 'inactiva'} · Trackers:{' '}
          {capabilities.features.trackers ? capabilities.tracker_provider : 'deshabilitado'}
        </Text>
      </View>
    ) : null}

    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
      ]}
    >
      <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
        Personalizacion del Asistente
      </Text>
      <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
        Cero configuracion manual: tu agente disena cada modulo segun AGENTS.md y te orienta si sera publico o privado antes de subirlo.
      </Text>
      {activeProfile && onRenameAssistant ? (
        <View style={styles.actionsRow}>
          <TextInput
            value={effectiveAssistantName}
            onChangeText={setNameDraft}
            placeholder="Nombre de tu asistente"
            placeholderTextColor={theme.colors.textMuted}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: theme.colors.bgElevated,
                borderColor: theme.colors.borderSubtle,
                color: theme.colors.textPrimary,
              },
            ]}
          />
          <Pressable
            onPress={() => {
              onRenameAssistant(activeProfile.id, effectiveAssistantName);
              setNameDraft(null);
            }}
            style={[
              styles.smallBtn,
              {
                backgroundColor: theme.colors.accentPrimarySoft,
                borderColor: theme.colors.accentPrimaryBorder,
              },
            ]}
          >
            <Text style={[styles.smallBtnText, { color: theme.colors.accentPrimary }]}>
              Guardar nombre
            </Text>
          </Pressable>
        </View>
      ) : null}
      <TextInput
        value={effectiveWorkspace}
        onChangeText={(value) => {
          setWorkspaceOverride(value);
          if (customizeHint) setCustomizeHint(null);
        }}
        placeholder="Ruta del workspace permitido (ej. ruta a ai-portable-assistant)"
        placeholderTextColor={theme.colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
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
        value={goalText}
        onChangeText={setGoalText}
        placeholder="Objetivo inicial (opcional, ej. monitor de CI)"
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
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.ideaChipsRow}>
        {ideas.map((idea) => (
          <Pressable
            key={idea.id}
            onPress={() => setGoalText(idea.goalPrompt)}
            style={[
              styles.smallBtn,
              {
                backgroundColor: theme.colors.bgElevated,
                borderColor: theme.colors.borderSubtle,
              },
            ]}
          >
            <Text style={[styles.smallBtnText, { color: theme.colors.textSecondary }]}>
              + {idea.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={styles.actionsRow}>
        {(
          [
            ['public', 'Publico / PR'],
            ['private', 'Privado'],
            ['ask', 'Preguntar'],
          ] as const
        ).map(([visId, visLabel]) => {
          const active = visibility === visId;
          return (
            <Pressable
              key={visId}
              onPress={() => {
                setVisibility(visId);
                if (visId === 'public') setRepoWorkflow('keep_fork_branch');
                if (visId === 'private') setRepoWorkflow('detach_own_repo');
              }}
              style={[
                styles.smallBtn,
                {
                  flex: 1,
                  backgroundColor: active ? theme.colors.accentWarmSoft : theme.colors.bgElevated,
                  borderColor: active ? theme.colors.accentWarmBorder : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.smallBtnText,
                  { color: active ? theme.colors.accentWarm : theme.colors.textSecondary },
                ]}
              >
                {visLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.actionsRow}>
        {(
          [
            ['keep_fork_branch', 'Fork / Rama'],
            ['detach_own_repo', 'Desligar Repo'],
          ] as const
        ).map(([modeId, modeLabel]) => {
          const active = repoWorkflow === modeId;
          return (
            <Pressable
              key={modeId}
              onPress={() => setRepoWorkflow(modeId)}
              style={[
                styles.smallBtn,
                {
                  flex: 1,
                  backgroundColor: active ? theme.colors.activeChipBg : theme.colors.bgElevated,
                  borderColor: active ? theme.colors.activeChipBorder : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.smallBtnText,
                  { color: active ? theme.colors.activeChipText : theme.colors.textSecondary },
                ]}
              >
                {modeLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {customizeHint ? (
        <Text style={[styles.hintError, { color: theme.colors.danger }]}>{customizeHint}</Text>
      ) : null}
      <Pressable
        onPress={() => void handleCustomizePress()}
        disabled={busy || !activeProfile}
        accessibilityRole="button"
        style={[
          styles.primaryActionBtn,
          {
            backgroundColor: theme.colors.activeChipBg,
            borderColor: theme.colors.activeChipBorder,
            opacity: busy || !activeProfile ? 0.55 : 1,
          },
        ]}
      >
        <Text style={[styles.primaryActionText, { color: theme.colors.activeChipText }]}>
          Personalizar mi asistente
        </Text>
      </Pressable>
    </View>

    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
      ]}
    >
      <View style={styles.rowBetween}>
        <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>Apple Watch</Text>
        <Pressable
          onPress={onSyncWatch}
          style={[
            styles.smallBtn,
            {
              backgroundColor: theme.colors.accentPrimarySoft,
              borderColor: theme.colors.accentPrimaryBorder,
            },
          ]}
        >
          <Text style={[styles.smallBtnText, { color: theme.colors.accentPrimary }]}>
            Sincronizar
          </Text>
        </Pressable>
      </View>
      <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
        {watchStatusText}
      </Text>
    </View>

    {onOpenNetworkHealth ? (
      <View
        style={[
          styles.card,
          { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
        ]}
      >
        <View style={styles.rowBetween}>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            Salud de Red y Notificaciones Push
          </Text>
          <Pressable
            onPress={onOpenNetworkHealth}
            style={[
              styles.smallBtn,
              {
                backgroundColor: theme.colors.accentPrimarySoft,
                borderColor: theme.colors.accentPrimaryBorder,
              },
            ]}
          >
            <Text style={[styles.smallBtnText, { color: theme.colors.accentPrimary }]}>
              Diagnostico
            </Text>
          </Pressable>
        </View>
        <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
          Verifica Tailscale, IP local, estado del servicio, Push Token y prueba alertas en pantalla bloqueada.
        </Text>
      </View>
    ) : null}

    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
      ]}
    >
      <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>Tema Visual</Text>
      <View style={styles.themesGrid}>
        {THEME_LIST.map((item) => {
          const active = item.id === theme.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => onSelectTheme(item.id)}
              style={[
                styles.themePill,
                {
                  backgroundColor: active ? theme.colors.activeChipBg : theme.colors.bgElevated,
                  borderColor: active ? theme.colors.activeChipBorder : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.smallBtnText,
                  { color: active ? theme.colors.activeChipText : theme.colors.textPrimary },
                ]}
              >
                {item.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  </View>
  );
};

const styles = StyleSheet.create({
  container: { gap: 10 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  addBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  addBtnText: { fontSize: 13, fontWeight: '700' },
  card: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 6,
  },
  cardTitle: { fontSize: 14, fontWeight: '700', flex: 1, flexShrink: 1 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  mutedText: { fontSize: 13 },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  smallBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: { fontSize: 13, fontWeight: '700' },
  themesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  ideaChipsRow: { gap: 8, paddingVertical: 2 },
  themePill: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  input: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13,
  },
  hintError: {
    fontSize: 12,
    lineHeight: 17,
  },
  primaryActionBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  primaryActionText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
