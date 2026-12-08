import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AgentSession } from '../../api/aipaClient';
import { getThemedModelVisual } from '../../theme/modelColors';
import { useAppTheme } from '../../theme/useAppTheme';
import { formatRelativeTime } from '../../utils/formatTime';
import { REAL_ANTIGRAVITY_MODELS, renderModelGlyph } from '../AntigravityHeaderFace';
import { ArchiveIcon, ChevronRightIcon, PinIcon } from '../icons';
import { normalizeModelTier } from '../galaxy/galaxyTypes';
import { ModelSelectorBar } from './ModelSelectorBar';

interface Props {
  item: AgentSession;
  isAnchor: boolean;
  isPinned: boolean;
  selectedModel: string;
  onSelect: () => void;
  onTogglePin: () => void;
  onToggleAnchor?: () => void;
  onSelectModel: (modelId: string) => void;
  onOpenActions: () => void;
}

function shortWorkspace(raw: string): string {
  const parts = raw.replace(/\/+$/, '').split('/').filter(Boolean);
  return parts[parts.length - 1] || raw;
}

function formatProviderName(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return 'Agente';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export const SessionCard: React.FC<Props> = ({
  item,
  isAnchor,
  isPinned,
  selectedModel,
  onSelect,
  onTogglePin,
  onSelectModel,
  onOpenActions,
}) => {
  const appTheme = useAppTheme();
  const [showModelBar, setShowModelBar] = useState(false);

  const isWaiting = item.status === 'waiting' || item.pending_interactions.length > 0;
  const isRunning = item.status === 'running';
  const accent = isWaiting
    ? appTheme.planet.waitingColor
    : isRunning
      ? appTheme.planet.activeColor
      : isAnchor
        ? appTheme.colors.accentWarm
        : appTheme.colors.accentPrimary;

  const normModel = normalizeModelTier(selectedModel || item.model || 'hydrogen');
  const modelMeta =
    REAL_ANTIGRAVITY_MODELS.find((m) => m.id === normModel) || REAL_ANTIGRAVITY_MODELS[0];
  const modelVisual = getThemedModelVisual(modelMeta.id, appTheme);
  const relativeTime = formatRelativeTime(item.updated_at);
  const wsShort = shortWorkspace(item.workspace);

  const cleanPreview =
    item.preview && item.preview.trim().toLowerCase() !== item.title.trim().toLowerCase()
      ? item.preview.trim()
      : null;

  return (
    <View
      style={[
        s.card,
        {
          backgroundColor: appTheme.colors.bgCard,
          borderColor:
            isWaiting || isRunning || isAnchor ? accent : appTheme.colors.borderSubtle,
        },
      ]}
    >
      <Pressable
        onPress={onSelect}
        accessibilityRole="button"
        accessibilityLabel={`Abrir sesion ${item.title}`}
      >
        <View style={s.cardTop}>
          <View style={s.tagsRow}>
            <View style={[s.wsPill, { backgroundColor: appTheme.colors.bgElevated }]}>
              <Text style={[s.wsText, { color: appTheme.colors.textSecondary }]} numberOfLines={1}>
                {formatProviderName(item.provider)} · {wsShort}
              </Text>
            </View>

            <Pressable
              onPress={() => setShowModelBar((v) => !v)}
              hitSlop={6}
              style={[
                s.modelPill,
                {
                  backgroundColor: modelVisual.softBg,
                  borderColor: modelVisual.borderColor,
                },
              ]}
              accessibilityLabel={`Modelo ${modelMeta.name}. Toca para cambiar.`}
            >
              {renderModelGlyph(modelMeta.id, 10, modelVisual.color)}
              <Text style={[s.modelPillText, { color: modelVisual.color }]} numberOfLines={1}>
                {modelMeta.shortLabel}
              </Text>
            </Pressable>

            {item.is_subagent ? (
              <View style={[s.tagBadge, { backgroundColor: appTheme.colors.bgElevated }]}>
                <Text style={[s.tagBadgeText, { color: appTheme.colors.textMuted }]}>Subagente</Text>
              </View>
            ) : null}

            {isAnchor ? (
              <View
                style={[
                  s.tagBadge,
                  {
                    backgroundColor: appTheme.colors.accentWarmSoft,
                    borderColor: appTheme.colors.accentWarmBorder,
                    borderWidth: 1,
                  },
                ]}
              >
                <Text style={[s.tagBadgeText, { color: appTheme.colors.accentWarm }]}>
                  Principal
                </Text>
              </View>
            ) : null}

            {isPinned ? (
              <View
                style={[
                  s.tagBadge,
                  {
                    backgroundColor: appTheme.colors.accentPrimarySoft,
                    borderColor: appTheme.colors.accentPrimaryBorder,
                    borderWidth: 1,
                  },
                ]}
              >
                <PinIcon size={9} color={appTheme.colors.accentPrimary} />
                <Text style={[s.tagBadgeText, { color: appTheme.colors.accentPrimary }]}>
                  Fijada
                </Text>
              </View>
            ) : null}

            {item.archived ? (
              <View style={[s.tagBadge, { backgroundColor: appTheme.colors.bgElevated }]}>
                <ArchiveIcon size={9} color={appTheme.colors.textMuted} />
                <Text style={[s.tagBadgeText, { color: appTheme.colors.textMuted }]}>
                  Archivada
                </Text>
              </View>
            ) : null}
          </View>

          <View style={s.metaRight}>
            <View
              style={[
                s.statusBadge,
                { backgroundColor: `${accent}20`, borderColor: `${accent}66` },
              ]}
            >
              <View style={[s.statusDot, { backgroundColor: accent }]} />
              <Text style={[s.statusText, { color: accent }]}>
                {isWaiting ? 'Permisos' : isRunning ? 'Activa' : 'Lista'}
              </Text>
            </View>
            <Pressable
              onPress={onOpenActions}
              hitSlop={8}
              style={[
                s.moreBtn,
                {
                  backgroundColor: appTheme.colors.bgElevated,
                  borderColor: appTheme.colors.borderSubtle,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Opciones de sesion"
            >
              <Text style={[s.moreBtnText, { color: appTheme.colors.textSecondary }]}>···</Text>
            </Pressable>
          </View>
        </View>

        <View style={s.bodyRow}>
          <View style={s.bodyCopy}>
            <View style={s.titleRow}>
              <Text style={[s.cardTitle, { color: appTheme.colors.textPrimary }]} numberOfLines={2}>
                {item.title}
              </Text>
              {relativeTime ? (
                <Text style={[s.timeText, { color: appTheme.colors.textMuted }]}>
                  {relativeTime}
                </Text>
              ) : null}
            </View>
            {cleanPreview ? (
              <Text
                style={[s.previewText, { color: appTheme.colors.textSecondary }]}
                numberOfLines={2}
              >
                {cleanPreview}
              </Text>
            ) : null}
            {item.pending_interactions.length > 0 ? (
              <Text
                style={[s.pendingNote, { color: appTheme.planet.waitingColor }]}
                numberOfLines={1}
              >
                Pendiente: {item.pending_interactions[0].title}
              </Text>
            ) : null}
          </View>
          <ChevronRightIcon size={16} color={appTheme.colors.textMuted} />
        </View>
      </Pressable>

      {showModelBar ? (
        <View style={s.modelBarWrap}>
          <ModelSelectorBar
            selectedModel={normModel}
            onSelectModel={(nextModel) => {
              setShowModelBar(false);
              onSelectModel(nextModel);
            }}
          />
        </View>
      ) : null}

      <View style={s.cardActionsRow}>
        <Pressable
          onPress={onTogglePin}
          accessibilityRole="button"
          accessibilityLabel={isPinned ? 'Soltar conversacion' : 'Fijar conversacion'}
          style={[
            s.actionBtn,
            {
              backgroundColor: isPinned
                ? appTheme.colors.accentPrimarySoft
                : appTheme.colors.bgElevated,
              borderColor: isPinned
                ? appTheme.colors.accentPrimaryBorder
                : appTheme.colors.borderSubtle,
            },
          ]}
        >
          <PinIcon
            size={12}
            color={isPinned ? appTheme.colors.accentPrimary : appTheme.colors.textSecondary}
          />
          <Text
            style={[
              s.actionBtnText,
              {
                color: isPinned
                  ? appTheme.colors.accentPrimary
                  : appTheme.colors.textSecondary,
              },
            ]}
          >
            {isPinned ? 'Soltar' : 'Fijar'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
};

const s = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 13, gap: 8 },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 6,
  },
  tagsRow: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 },
  wsPill: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 7 },
  wsText: { fontSize: 10.5, fontWeight: '600' },
  modelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 7,
    borderWidth: 1,
  },
  modelPillText: { fontSize: 10.5, fontWeight: '700' },
  tagBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 7,
  },
  tagBadgeText: { fontSize: 10, fontWeight: '700' },
  metaRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontSize: 10, fontWeight: '800' },
  moreBtn: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 7,
    borderWidth: 1,
  },
  moreBtnText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  timeText: { fontSize: 10.5, fontWeight: '600' },
  bodyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  bodyCopy: { flex: 1, minWidth: 0, gap: 3 },
  cardTitle: { flex: 1, fontSize: 14.5, fontWeight: '700', lineHeight: 19 },
  previewText: { fontSize: 12.5, lineHeight: 17 },
  pendingNote: { fontSize: 11.5, fontWeight: '600', marginTop: 1 },
  modelBarWrap: { borderRadius: 10, overflow: 'hidden', marginTop: 2 },
  cardActionsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  actionBtnText: { fontSize: 11.5, fontWeight: '700' },
});
