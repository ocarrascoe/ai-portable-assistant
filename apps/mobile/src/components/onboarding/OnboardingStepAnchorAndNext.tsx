import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { AgentSession, WorkspaceEntry } from '../../api/aipaClient';
import type { AppTheme } from '../../theme/themes';
import { CopyCommandCard } from './CopyCommandCard';
import { buildRebrandCommand } from './providerCatalog';

export const CREATE_ANCHOR_SENTINEL = '__create_new_anchor__';

interface Props {
  theme: AppTheme;
  assistantName: string;
  anchorSessionId: string | null;
  onSelectAnchor: (sessionId: string | null) => void;
  anchorCandidates: AgentSession[];
  workspaces: WorkspaceEntry[];
  newAnchorWorkspace: string;
  onChangeNewAnchorWorkspace: (ws: string) => void;
  loadingAnchors: boolean;
  onRefreshAnchors: () => void;
  sendToAnchorOnFinish: boolean;
  onToggleSendToAnchor: (next: boolean) => void;
}

export const OnboardingStepAnchorAndNext: React.FC<Props> = ({
  theme,
  assistantName,
  anchorSessionId,
  onSelectAnchor,
  anchorCandidates,
  workspaces,
  newAnchorWorkspace,
  onChangeNewAnchorWorkspace,
  loadingAnchors,
  onRefreshAnchors,
  sendToAnchorOnFinish,
  onToggleSendToAnchor,
}) => {
  const createNewSelected = anchorSessionId === CREATE_ANCHOR_SENTINEL;

  return (
    <View style={s.section}>
      <Text style={[s.stepTitle, { color: theme.colors.textPrimary }]}>
        3. Conversacion Ancla y Siguientes Pasos
      </Text>
      <Text style={[s.stepHint, { color: theme.colors.textSecondary }]}>
        Elige a que chat llegaran tus mensajes rapidos y voz por defecto. Podras conectar otros proveedores (Copilot, Antigravity, Claude o Codex) y cambiar de sesion en cualquier momento.
      </Text>

      <View style={s.rowBetween}>
        <Text style={[s.label, { color: theme.colors.textSecondary }]} numberOfLines={2}>
          Conversacion ancla
        </Text>
        <Pressable
          onPress={onRefreshAnchors}
          disabled={loadingAnchors}
          accessibilityRole="button"
          accessibilityLabel="Actualizar lista de sesiones"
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

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.chipsRow}
      >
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
            numberOfLines={1}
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
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={s.chipsRow}
            >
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
                      numberOfLines={1}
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

      <View
        style={[
          s.infoCard,
          {
            backgroundColor: theme.colors.bgCard,
            borderColor: theme.colors.borderSubtle,
          },
        ]}
      >
        <Text style={[s.infoTitle, { color: theme.colors.textPrimary }]}>
          Que puedes construir ahora con tu agente
        </Text>
        <Text style={[s.infoBullet, { color: theme.colors.textSecondary }]}>
          - Pidele en el chat ancla que agregue modulos modulares: trackers (Jira, Notion, ROADMAP.md), accesos rapidos, CI/CD o domotica.
        </Text>
        <Text style={[s.infoBullet, { color: theme.colors.textSecondary }]}>
          - Pidele aislar tu asistente en un repositorio privado o mantener fork publico (`scripts/aipa-detach-repo.sh`).
        </Text>
        <Text style={[s.infoBullet, { color: theme.colors.textSecondary }]}>
          - El nombre "{assistantName}" ya se mostrara dentro de la app; si lo quieres tambien en el icono de iOS, recompila con el comando de abajo.
        </Text>
      </View>

      <CopyCommandCard
        theme={theme}
        label="Notificaciones push en iPhone (app ntfy)"
        value="grep '^AIPA_NTFY_TOPIC=' ~/.aipa/.env"
        helper="Instala la app gratuita ntfy en tu iPhone y suscribete a ese topic para recibir avisos en segundo plano (sin cuenta Apple de pago)."
      />

      <CopyCommandCard
        theme={theme}
        label={`Recompilar app nativa como "${assistantName}" (opcional)`}
        value={buildRebrandCommand(assistantName)}
      />

      <Pressable
        onPress={() => onToggleSendToAnchor(!sendToAnchorOnFinish)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: sendToAnchorOnFinish }}
        style={[
          s.toggleCard,
          {
            backgroundColor: sendToAnchorOnFinish
              ? theme.colors.accentPrimarySoft
              : theme.colors.bgCard,
            borderColor: sendToAnchorOnFinish
              ? theme.colors.accentPrimaryBorder
              : theme.colors.borderSubtle,
          },
        ]}
      >
        <Text style={[s.toggleTitle, { color: theme.colors.textPrimary }]}>
          {sendToAnchorOnFinish ? '[x] ' : '[ ] '}Enviar bienvenida al agente al terminar
        </Text>
        <Text style={[s.toggleSub, { color: theme.colors.textSecondary }]}>
          Opcional: inicia una breve entrevista en el chat ancla para crear tu primer modulo.
        </Text>
      </Pressable>
    </View>
  );
};

const s = StyleSheet.create({
  section: { gap: 12 },
  stepTitle: { fontSize: 20, fontWeight: '700' },
  stepHint: { fontSize: 13, lineHeight: 19 },
  label: { flex: 1, flexShrink: 1, fontSize: 13, fontWeight: '700' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 4,
  },
  smallBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  smallBtnText: { fontSize: 12, fontWeight: '700' },
  wsPicker: { gap: 8 },
  chipsRow: { gap: 8, paddingVertical: 2 },
  chip: {
    minHeight: 40,
    maxWidth: 240,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  chipText: { fontSize: 12.5, fontWeight: '700' },
  input: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13.5,
  },
  infoCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  infoTitle: { fontSize: 13.5, fontWeight: '700' },
  infoBullet: { fontSize: 12.5, lineHeight: 18 },
  toggleCard: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  toggleTitle: { fontSize: 13, fontWeight: '700' },
  toggleSub: { fontSize: 12, lineHeight: 17 },
});
