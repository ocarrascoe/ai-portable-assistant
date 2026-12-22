import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { AgentSession, SecurityProfile, WorkspaceEntry } from '../../api/aipaClient';
import {
  resolveAvailableCustomizationIdeas,
  type RepoWorkflowMode,
  type VisibilityScope,
} from '../../extensions/registry';
import type { AppTheme } from '../../theme/themes';
import { CopyCommandCard } from './CopyCommandCard';
import { buildRebrandCommand } from './providerCatalog';

export const CREATE_ANCHOR_SENTINEL = '__create_new_anchor__';

interface Props {
  theme: AppTheme;
  assistantName: string;
  profile: SecurityProfile;
  anchorSessionId: string | null;
  onSelectAnchor: (sessionId: string | null) => void;
  anchorCandidates: AgentSession[];
  workspaces: WorkspaceEntry[];
  newAnchorWorkspace: string;
  onChangeNewAnchorWorkspace: (ws: string) => void;
  loadingAnchors: boolean;
  onRefreshAnchors: () => void;
  repoWorkflow: RepoWorkflowMode;
  onSelectRepoWorkflow: (mode: RepoWorkflowMode) => void;
  visibility: VisibilityScope;
  onSelectVisibility: (scope: VisibilityScope) => void;
  selectedIdeaId: string | null;
  onSelectIdea: (id: string | null, goalPrompt: string) => void;
  customGoal: string;
  onChangeCustomGoal: (text: string) => void;
  sendToAnchorOnFinish: boolean;
  onToggleSendToAnchor: (next: boolean) => void;
}

export const OnboardingStepAnchorAndNext: React.FC<Props> = ({
  theme,
  assistantName,
  profile,
  anchorSessionId,
  onSelectAnchor,
  anchorCandidates,
  workspaces,
  newAnchorWorkspace,
  onChangeNewAnchorWorkspace,
  loadingAnchors,
  onRefreshAnchors,
  repoWorkflow,
  onSelectRepoWorkflow,
  visibility,
  onSelectVisibility,
  selectedIdeaId,
  onSelectIdea,
  customGoal,
  onChangeCustomGoal,
  sendToAnchorOnFinish,
  onToggleSendToAnchor,
}) => {
  const ideas = resolveAvailableCustomizationIdeas(profile);
  const createNewSelected = anchorSessionId === CREATE_ANCHOR_SENTINEL;

  return (
    <View style={s.section}>
      <Text style={[s.stepTitle, { color: theme.colors.textPrimary }]}>
        5. Personalizacion y Visibilidad
      </Text>
      <Text style={[s.stepHint, { color: theme.colors.textSecondary }]}>
        Despues de este paso no tendras que configurar nada manualmente: tu agente creara los modulos nuevos y te guiara si lo que construyes es publico o privado.
      </Text>

      <Text style={[s.label, { color: theme.colors.textSecondary }]}>
        Visibilidad inicial al subir cambios
      </Text>
      <View style={s.listGap}>
        {(
          [
            {
              id: 'public' as const,
              title: 'Publico / Compartible (Fork o PR)',
              desc: 'Todo modulo nuevo se disena generico, sin datos personales, listo para compartir en fork o PR.',
            },
            {
              id: 'private' as const,
              title: 'Privado / Repo propio',
              desc: 'Tu agente aislara tus cambios en tu repositorio privado (desligado del upstream) y protegera credenciales.',
            },
            {
              id: 'ask' as const,
              title: 'Preguntar en cada modulo',
              desc: 'El asistente te orientara en el chat sobre si conviene mantenerlo publico o moverlo a privado.',
            },
          ]
        ).map((opt) => {
          const selected = visibility === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => onSelectVisibility(opt.id)}
              style={[
                s.cardItem,
                {
                  backgroundColor: selected ? theme.colors.accentWarmSoft : theme.colors.bgCard,
                  borderColor: selected ? theme.colors.accentWarm : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text style={[s.cardItemTitle, { color: theme.colors.textPrimary }]}>{opt.title}</Text>
              <Text style={[s.cardItemSub, { color: theme.colors.textSecondary }]}>{opt.desc}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[s.label, { color: theme.colors.textSecondary }]}>
        Estrategia Git automatica
      </Text>
      <View style={s.listGap}>
        {(
          [
            {
              id: 'keep_fork_branch' as const,
              title: 'Mantener enlace (Fork / Rama propia)',
              desc: 'Conserva upstream de ai-portable-assistant y desarrolla en tu rama/fork para recibir mejoras y compartir PRs.',
            },
            {
              id: 'detach_own_repo' as const,
              title: 'Desligar hacia tu propio repositorio privado',
              desc: 'Desconecta el remoto de plantilla (scripts/aipa-detach-repo.sh --mode detach) para tus integraciones propias.',
            },
            {
              id: 'skip' as const,
              title: 'Decidir mas adelante',
              desc: 'Deja la configuracion Git actual sin cambios por ahora.',
            },
          ]
        ).map((opt) => {
          const selected = repoWorkflow === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => onSelectRepoWorkflow(opt.id)}
              style={[
                s.cardItem,
                {
                  backgroundColor: selected ? theme.colors.accentPrimarySoft : theme.colors.bgCard,
                  borderColor: selected ? theme.colors.accentPrimary : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text style={[s.cardItemTitle, { color: theme.colors.textPrimary }]}>{opt.title}</Text>
              <Text style={[s.cardItemSub, { color: theme.colors.textSecondary }]}>{opt.desc}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={s.rowBetween}>
        <Text style={[s.label, { color: theme.colors.textSecondary }]}>
          Primer objetivo para tu asistente (cero configuracion manual)
        </Text>
        <Pressable onPress={() => onToggleSendToAnchor(!sendToAnchorOnFinish)}>
          <Text style={[s.smallBtnText, { color: theme.colors.accentPrimary }]}>
            {sendToAnchorOnFinish ? 'Enviar al terminar: SI' : 'Enviar al terminar: NO'}
          </Text>
        </Pressable>
      </View>

      {sendToAnchorOnFinish ? (
        <View style={s.listGap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.chipsRow}
          >
            <Pressable
              onPress={() => onSelectIdea('interview', '')}
              style={[
                s.chip,
                {
                  backgroundColor:
                    selectedIdeaId === 'interview'
                      ? theme.colors.activeChipBg
                      : theme.colors.bgElevated,
                  borderColor:
                    selectedIdeaId === 'interview'
                      ? theme.colors.activeChipBorder
                      : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  s.chipText,
                  {
                    color:
                      selectedIdeaId === 'interview'
                        ? theme.colors.activeChipText
                        : theme.colors.textSecondary,
                  },
                ]}
              >
                Entrevista abierta
              </Text>
            </Pressable>

            {ideas.map((idea) => {
              const chosen = selectedIdeaId === idea.id;
              return (
                <Pressable
                  key={idea.id}
                  onPress={() => onSelectIdea(idea.id, idea.goalPrompt)}
                  style={[
                    s.chip,
                    {
                      backgroundColor: chosen
                        ? theme.colors.activeChipBg
                        : theme.colors.bgElevated,
                      borderColor: chosen
                        ? theme.colors.activeChipBorder
                        : theme.colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      s.chipText,
                      {
                        color: chosen
                          ? theme.colors.activeChipText
                          : theme.colors.textSecondary,
                      },
                    ]}
                  >
                    {idea.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <TextInput
            value={customGoal}
            onChangeText={(text) => {
              onSelectIdea(null, text);
              onChangeCustomGoal(text);
            }}
            placeholder="Describe que quieres construir primero o dejalo vacio para entrevista..."
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[
              s.inputMulti,
              {
                backgroundColor: theme.colors.bgCard,
                borderColor: theme.colors.borderSubtle,
                color: theme.colors.textPrimary,
              },
            ]}
          />
        </View>
      ) : null}

      <View style={s.rowBetween}>
        <Text style={[s.label, { color: theme.colors.textSecondary }]}>
          Conversacion ancla (chat por defecto para voz y despacho)
        </Text>
        <Pressable
          onPress={onRefreshAnchors}
          disabled={loadingAnchors}
          style={[
            s.smallBtn,
            {
              backgroundColor: theme.colors.accentPrimarySoft,
              borderColor: theme.colors.accentPrimaryBorder,
              opacity: loadingAnchors ? 0.55 : 1,
            },
          ]}
        >
          <Text style={[s.smallBtnText, { color: theme.colors.accentPrimary }]}>
            {loadingAnchors ? 'Buscando...' : 'Actualizar'}
          </Text>
        </Pressable>
      </View>
      <Text style={[s.stepHint, { color: theme.colors.textMuted }]}>
        Puedes tener Copilot y Antigravity conectados a la vez; el ancla solo define a que chat llegan los mensajes rapidos por defecto.
      </Text>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipsRow}>
        <Pressable
          onPress={() => onSelectAnchor(CREATE_ANCHOR_SENTINEL)}
          style={[
            s.chip,
            {
              backgroundColor: createNewSelected ? theme.colors.activeChipBg : theme.colors.bgCard,
              borderColor: createNewSelected
                ? theme.colors.activeChipBorder
                : theme.colors.accentPrimaryBorder,
            },
          ]}
        >
          <Text
            style={[
              s.chipText,
              { color: createNewSelected ? theme.colors.activeChipText : theme.colors.accentPrimary },
            ]}
          >
            + Nuevo chat automatico
          </Text>
        </Pressable>

        {anchorCandidates.map((item) => {
          const selected = anchorSessionId === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => onSelectAnchor(selected ? null : item.id)}
              style={[
                s.chip,
                {
                  backgroundColor: selected ? theme.colors.activeChipBg : theme.colors.bgCard,
                  borderColor: selected ? theme.colors.activeChipBorder : theme.colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  s.chipText,
                  { color: selected ? theme.colors.activeChipText : theme.colors.textSecondary },
                ]}
                numberOfLines={1}
              >
                {item.title}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {createNewSelected ? (
        <View style={s.wsPicker}>
          {workspaces.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipsRow}>
              {workspaces.slice(0, 10).map((ws) => {
                const chosen = newAnchorWorkspace === ws.path;
                return (
                  <Pressable
                    key={ws.path}
                    onPress={() => onChangeNewAnchorWorkspace(ws.path)}
                    style={[
                      s.chip,
                      {
                        backgroundColor: chosen ? theme.colors.activeChipBg : theme.colors.bgElevated,
                        borderColor: chosen ? theme.colors.activeChipBorder : theme.colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        s.chipText,
                        { color: chosen ? theme.colors.activeChipText : theme.colors.textSecondary },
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
            value={newAnchorWorkspace}
            onChangeText={onChangeNewAnchorWorkspace}
            placeholder="/ruta/a/tu/repositorio"
            placeholderTextColor={theme.colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              s.input,
              {
                backgroundColor: theme.colors.bgCard,
                borderColor: theme.colors.borderSubtle,
                color: theme.colors.textPrimary,
              },
            ]}
          />
        </View>
      ) : null}

      <CopyCommandCard
        theme={theme}
        label={`Recompilar app nativa como "${assistantName}" (opcional)`}
        value={buildRebrandCommand(assistantName)}
        helper={`"${assistantName}" ya se mostrara dentro de la app. Ejecuta este comando solo si tambien quieres cambiar el nombre en la pantalla de inicio de iOS.`}
      />
    </View>
  );
};

const s = StyleSheet.create({
  section: { gap: 12 },
  stepTitle: { fontSize: 20, fontWeight: '700' },
  stepHint: { fontSize: 13, lineHeight: 19 },
  label: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  smallBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  smallBtnText: { fontSize: 12, fontWeight: '700' },
  listGap: { gap: 8 },
  cardItem: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  cardItemTitle: { fontSize: 13.5, fontWeight: '700' },
  cardItemSub: { fontSize: 12, lineHeight: 17 },
  wsPicker: { gap: 8 },
  chipsRow: { gap: 8, paddingVertical: 2 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  chipText: { fontSize: 12, fontWeight: '700' },
  input: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13.5,
  },
  inputMulti: {
    minHeight: 74,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
});
