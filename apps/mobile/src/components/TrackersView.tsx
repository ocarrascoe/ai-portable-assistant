import React, { useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type { TrackerItem } from '../api/aipaClient';
import type { AppTheme } from '../theme/themes';
import { RefreshIcon } from './icons';
import { SwipeableTaskCard } from './SwipeableTaskCard';

export type TaskQuickAction = 'tests' | 'rethink' | 'breakdown';

interface TrackersViewProps {
  theme: AppTheme;
  provider: string;
  items: TrackerItem[];
  busy: boolean;
  onRefresh?: () => void;
  onDispatchItem: (itemId: string) => Promise<void>;
  onMarkDone: (itemId: string) => Promise<void>;
  onDiscardItem?: (itemId: string) => Promise<void>;
  onRunTaskAction?: (item: TrackerItem, action: TaskQuickAction) => Promise<void>;
}

type StatusBucket = 'active' | 'in_progress' | 'pending' | 'done' | 'all';

function inferProjectGroup(item: TrackerItem): string {
  const prefix = item.key.split('-')[0]?.trim();
  return prefix || 'General';
}

function classifyStatus(status: string): 'pending' | 'in_progress' | 'done' {
  const low = status.toLowerCase();
  if (
    low.includes('done') ||
    low.includes('hech') ||
    low.includes('complet') ||
    low.includes('closed') ||
    low.includes('descart')
  ) {
    return 'done';
  }
  if (
    low.includes('progress') ||
    low.includes('progres') ||
    low.includes('curso') ||
    low.includes('doing')
  ) {
    return 'in_progress';
  }
  return 'pending';
}

export const TrackersView: React.FC<TrackersViewProps> = ({
  theme,
  provider,
  items,
  busy,
  onRefresh,
  onDispatchItem,
  onMarkDone,
  onDiscardItem,
  onRunTaskAction,
}) => {
  const { width } = useWindowDimensions();
  const isWide = width >= 768;
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusBucket>('active');
  const [kanbanEnabled, setKanbanEnabled] = useState<boolean>(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const showKanban = isWide && kanbanEnabled;

  const projects = useMemo(
    () => Array.from(new Set(items.map(inferProjectGroup))).sort(),
    [items],
  );

  const projectItems = useMemo(
    () =>
      items.filter(
        (item) => projectFilter === 'all' || inferProjectGroup(item) === projectFilter,
      ),
    [items, projectFilter],
  );

  const counts = useMemo(() => {
    let active = 0;
    let inProgress = 0;
    let pending = 0;
    let done = 0;
    for (const item of projectItems) {
      const bucket = classifyStatus(item.status);
      if (bucket === 'done') {
        done += 1;
      } else {
        active += 1;
        if (bucket === 'in_progress') inProgress += 1;
        else pending += 1;
      }
    }
    return { all: projectItems.length, active, inProgress, pending, done };
  }, [projectItems]);

  const visibleItems = useMemo(
    () =>
      projectItems.filter((item) => {
        const bucket = classifyStatus(item.status);
        if (statusFilter === 'active') return bucket !== 'done';
        if (statusFilter === 'in_progress') return bucket === 'in_progress';
        if (statusFilter === 'pending') return bucket === 'pending';
        if (statusFilter === 'done') return bucket === 'done';
        return true;
      }),
    [projectItems, statusFilter],
  );

  const confirmDiscard = (item: TrackerItem) => {
    const handler = onDiscardItem ?? onMarkDone;
    Alert.alert(
      'Descartar tarea',
      `Se marcara "${item.key}: ${item.summary}" como cerrada/descartada en ${provider}.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Confirmar',
          style: 'destructive',
          onPress: () => void handler(item.id),
        },
      ],
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.rowBetween}>
        <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
          Proyectos y tareas
        </Text>
        <View style={styles.headerActions}>
          {isWide ? (
            <Pressable
              onPress={() => setKanbanEnabled((prev) => !prev)}
              style={[
                styles.refreshBtn,
                { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
              ]}
            >
              <Text style={[styles.refreshText, { color: theme.colors.accentPrimary }]}>
                {showKanban ? 'Lista' : 'Tablero'}
              </Text>
            </Pressable>
          ) : null}
          {onRefresh ? (
            <Pressable
              onPress={onRefresh}
              style={[
                styles.refreshBtn,
                { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
              ]}
            >
              <RefreshIcon size={13} color={theme.colors.accentPrimary} />
              <Text style={[styles.refreshText, { color: theme.colors.accentPrimary }]}>
                Actualizar
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {projects.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {(['all', ...projects] as string[]).map((proj) => {
            const active = projectFilter === proj;
            return (
              <Pressable
                key={proj}
                onPress={() => setProjectFilter(proj)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? theme.colors.activeChipBg : theme.colors.bgCard,
                    borderColor: active ? theme.colors.activeChipBorder : theme.colors.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? theme.colors.activeChipText : theme.colors.textSecondary },
                  ]}
                >
                  {proj === 'all' ? `Todos (${projects.length})` : proj}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {showKanban ? (
        <View style={styles.kanbanRow}>
          {(
            [
              {
                title: 'Pendientes',
                color: theme.colors.accentPrimary,
                items: projectItems.filter((item) => classifyStatus(item.status) === 'pending'),
              },
              {
                title: 'En curso',
                color: theme.colors.accentWarm,
                items: projectItems.filter((item) => classifyStatus(item.status) === 'in_progress'),
              },
              {
                title: 'Hechas',
                color: theme.planet.speakingColor,
                items: projectItems.filter((item) => classifyStatus(item.status) === 'done'),
              },
            ] as const
          ).map((col) => (
            <View key={col.title} style={styles.kanbanCol}>
              <View style={styles.rowBetween}>
                <Text style={[styles.kanbanTitle, { color: col.color }]}>{col.title}</Text>
                <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>
                  {col.items.length}
                </Text>
              </View>
              {col.items.length === 0 ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
                  ]}
                >
                  <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
                    Sin tareas
                  </Text>
                </View>
              ) : (
                col.items.map((item) => {
                  const isDone = classifyStatus(item.status) === 'done';
                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.card,
                        {
                          backgroundColor: theme.colors.bgCard,
                          borderColor: theme.colors.borderSubtle,
                        },
                      ]}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={[styles.keyText, { color: theme.colors.accentPrimary }]}>
                          {item.key}
                        </Text>
                        <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>
                          {item.priority}
                        </Text>
                      </View>
                      <Text style={[styles.summaryText, { color: theme.colors.textPrimary }]}>
                        {item.summary}
                      </Text>
                      <View style={styles.miniActionsRow}>
                        <Pressable
                          onPress={() => void onDispatchItem(item.id)}
                          disabled={busy}
                          style={[
                            styles.miniActionBtn,
                            {
                              backgroundColor: theme.colors.activeChipBg,
                              borderColor: theme.colors.activeChipBorder,
                            },
                          ]}
                        >
                          <Text
                            style={[styles.miniActionText, { color: theme.colors.activeChipText }]}
                          >
                            Al chat
                          </Text>
                        </Pressable>
                        {!isDone ? (
                          <Pressable
                            onPress={() => void onMarkDone(item.id)}
                            disabled={busy}
                            style={[
                              styles.miniActionBtn,
                              {
                                backgroundColor: theme.colors.bgElevated,
                                borderColor: theme.colors.borderSubtle,
                              },
                            ]}
                          >
                            <Text
                              style={[styles.miniActionText, { color: theme.colors.textPrimary }]}
                            >
                              Hecha
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          ))}
        </View>
      ) : (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
          >
            {(
              [
                ['active', `Por hacer (${counts.active})`],
                ['in_progress', `En curso (${counts.inProgress})`],
                ['pending', `Pendientes (${counts.pending})`],
                ['done', `Hechas (${counts.done})`],
                ['all', `Todas (${counts.all})`],
              ] as Array<[StatusBucket, string]>
            ).map(([key, label]) => {
              const active = statusFilter === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setStatusFilter(key)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.colors.accentWarmSoft : theme.colors.bgCard,
                      borderColor: active
                        ? theme.colors.accentWarmBorder
                        : theme.colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: active ? theme.colors.accentWarm : theme.colors.textSecondary },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {visibleItems.length === 0 ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
          ]}
        >
          <Text style={[styles.mutedText, { color: theme.colors.textSecondary }]}>
            No hay tareas en este filtro.
          </Text>
        </View>
      ) : (
        visibleItems.map((item) => {
          const isDone = classifyStatus(item.status) === 'done';
          const isExpanded = expandedId === item.id;
          return (
            <SwipeableTaskCard
              key={item.id}
              theme={theme}
              isDone={isDone}
              disabled={busy}
              onSwipeComplete={() => void onMarkDone(item.id)}
              onSwipeDispatch={() => void onDispatchItem(item.id)}
              onSwipeDiscard={() => confirmDiscard(item)}
              onSwipeTests={
                onRunTaskAction ? () => void onRunTaskAction(item, 'tests') : undefined
              }
            >
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.colors.bgCard,
                    borderColor: isExpanded
                      ? theme.colors.accentPrimaryBorder
                      : theme.colors.borderSubtle,
                  },
                ]}
              >
                <Pressable
                  onPress={() => setExpandedId(isExpanded ? null : item.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Ver detalle de ${item.key}`}
                  style={styles.cardHeaderPress}
                >
                  <View style={styles.rowBetween}>
                    <Text style={[styles.keyText, { color: theme.colors.accentPrimary }]}>
                      {item.key}
                    </Text>
                    <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>
                      {item.status} · {item.priority}
                    </Text>
                  </View>
                  <Text style={[styles.summaryText, { color: theme.colors.textPrimary }]}>
                    {item.summary}
                  </Text>
                  {item.description ? (
                    <Text
                      style={[styles.mutedText, { color: theme.colors.textSecondary }]}
                      numberOfLines={isExpanded ? undefined : 2}
                    >
                      {item.description}
                    </Text>
                  ) : null}
                </Pressable>

                <View style={styles.miniActionsRow}>
                  <Pressable
                    onPress={() => void onDispatchItem(item.id)}
                    disabled={busy}
                    style={[
                      styles.miniActionBtn,
                      {
                        backgroundColor: theme.colors.activeChipBg,
                        borderColor: theme.colors.activeChipBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.miniActionText, { color: theme.colors.activeChipText }]}>
                      Despachar
                    </Text>
                  </Pressable>
                  {!isDone ? (
                    <Pressable
                      onPress={() => void onMarkDone(item.id)}
                      disabled={busy}
                      style={[
                        styles.miniActionBtn,
                        {
                          backgroundColor: theme.colors.bgElevated,
                          borderColor: theme.colors.borderSubtle,
                        },
                      ]}
                    >
                      <Text style={[styles.miniActionText, { color: theme.colors.textPrimary }]}>
                        Hecha
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => setExpandedId(isExpanded ? null : item.id)}
                    style={[
                      styles.miniMoreBtn,
                      {
                        backgroundColor: theme.colors.bgElevated,
                        borderColor: isExpanded
                          ? theme.colors.accentPrimaryBorder
                          : theme.colors.borderSubtle,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={isExpanded ? 'Ocultar acciones' : 'Mas acciones'}
                  >
                    <Text
                      style={[
                        styles.miniActionText,
                        { color: isExpanded ? theme.colors.accentPrimary : theme.colors.textSecondary },
                      ]}
                    >
                      {isExpanded ? 'Menos' : 'Mas'}
                    </Text>
                  </Pressable>
                </View>

                {isExpanded ? (
                  <View style={styles.quickActionsWrap}>
                    {onRunTaskAction ? (
                      <View style={styles.quickChipsRow}>
                        {(
                          [
                            ['tests', 'Correr tests'],
                            ['rethink', 'Repensar'],
                            ['breakdown', 'Desglosar tareas'],
                          ] as Array<[TaskQuickAction, string]>
                        ).map(([action, label]) => (
                          <Pressable
                            key={action}
                            onPress={() => void onRunTaskAction(item, action)}
                            disabled={busy}
                            style={[
                              styles.quickChip,
                              {
                                backgroundColor: theme.colors.accentPrimarySoft,
                                borderColor: theme.colors.accentPrimaryBorder,
                              },
                            ]}
                          >
                            <Text style={[styles.quickChipText, { color: theme.colors.accentPrimary }]}>
                              {label}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}

                    <Pressable
                      onPress={() => confirmDiscard(item)}
                      disabled={busy}
                      style={[
                        styles.actionBtn,
                        {
                          backgroundColor: theme.colors.dangerBg,
                          borderColor: theme.colors.dangerBorder,
                        },
                      ]}
                    >
                      <Text style={[styles.actionBtnText, { color: theme.colors.danger }]}>
                        Cerrar / Descartar
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </SwipeableTaskCard>
          );
        })
      )}
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { gap: 10 },
  sectionTitle: { flex: 1, flexShrink: 1, fontSize: 16, fontWeight: '700' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  kanbanRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  kanbanCol: { flex: 1, gap: 8 },
  kanbanTitle: { fontSize: 14, fontWeight: '700' },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    flexShrink: 0,
  },
  refreshText: { fontSize: 12, fontWeight: '700' },
  chipsRow: { gap: 6, paddingVertical: 2 },
  chip: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: { fontSize: 11.5, fontWeight: '600' },
  card: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  cardHeaderPress: { gap: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  keyText: { fontSize: 12, fontWeight: '700' },
  statusText: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  summaryText: { fontSize: 15, fontWeight: '700' },
  mutedText: { fontSize: 13, lineHeight: 18 },
  detailHint: { fontSize: 11.5, marginTop: 2 },
  miniActionsRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  miniActionBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  miniMoreBtn: {
    minHeight: 36,
    minWidth: 58,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  miniActionText: { fontSize: 12, fontWeight: '700' },
  quickActionsWrap: { gap: 8, marginTop: 2 },
  quickChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quickChip: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  quickChipText: { fontSize: 12, fontWeight: '700' },
  actionsRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  actionBtnText: { fontSize: 12.5, fontWeight: '700' },
});
