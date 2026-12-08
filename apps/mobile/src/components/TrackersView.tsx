import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { TrackerItem } from '../api/aipaClient';
import type { AppTheme } from '../theme/themes';
import { RefreshIcon } from './icons';

interface TrackersViewProps {
  theme: AppTheme;
  provider: string;
  items: TrackerItem[];
  busy: boolean;
  onRefresh?: () => void;
  onDispatchItem: (itemId: string) => Promise<void>;
  onMarkDone: (itemId: string) => Promise<void>;
}

type StatusBucket = 'active' | 'pending' | 'done' | 'all';

function inferProjectGroup(item: TrackerItem): string {
  const prefix = item.key.split('-')[0]?.trim();
  return prefix || 'General';
}

function classifyStatus(status: string): 'pending' | 'in_progress' | 'done' {
  const low = status.toLowerCase();
  if (low.includes('done') || low.includes('hech') || low.includes('complet') || low.includes('closed')) {
    return 'done';
  }
  if (low.includes('progress') || low.includes('progres') || low.includes('curso') || low.includes('doing')) {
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
}) => {
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusBucket>('active');

  const projects = useMemo(
    () => Array.from(new Set(items.map(inferProjectGroup))).sort(),
    [items],
  );

  const visibleItems = useMemo(
    () =>
      items.filter((item) => {
        if (projectFilter !== 'all' && inferProjectGroup(item) !== projectFilter) {
          return false;
        }
        const bucket = classifyStatus(item.status);
        if (statusFilter === 'active') return bucket !== 'done';
        if (statusFilter === 'pending') return bucket === 'pending';
        if (statusFilter === 'done') return bucket === 'done';
        return true;
      }),
    [items, projectFilter, statusFilter],
  );

  return (
    <View style={styles.container}>
      <View style={styles.rowBetween}>
        <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}>
          Tareas ({provider})
        </Text>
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

      {projects.length > 1 ? (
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
                  {proj === 'all' ? 'Todos' : proj}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {(
          [
            ['active', 'Activas'],
            ['pending', 'Pendientes'],
            ['done', 'Hechas'],
            ['all', `Todas (${items.length})`],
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
                  borderColor: active ? theme.colors.accentWarmBorder : theme.colors.borderSubtle,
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
          return (
            <View
              key={item.id}
              style={[
                styles.card,
                { backgroundColor: theme.colors.bgCard, borderColor: theme.colors.borderSubtle },
              ]}
            >
              <View style={styles.rowBetween}>
                <Text style={[styles.keyText, { color: theme.colors.accentPrimary }]}>{item.key}</Text>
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
                  numberOfLines={2}
                >
                  {item.description}
                </Text>
              ) : null}

              <View style={styles.actionsRow}>
                <Pressable
                  onPress={() => void onDispatchItem(item.id)}
                  disabled={busy}
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor: theme.colors.activeChipBg,
                      borderColor: theme.colors.activeChipBorder,
                    },
                  ]}
                >
                  <Text style={[styles.actionBtnText, { color: theme.colors.activeChipText }]}>
                    Despachar
                  </Text>
                </Pressable>
                {!isDone ? (
                  <Pressable
                    onPress={() => void onMarkDone(item.id)}
                    disabled={busy}
                    style={[
                      styles.actionBtn,
                      {
                        backgroundColor: theme.colors.bgElevated,
                        borderColor: theme.colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text style={[styles.actionBtnText, { color: theme.colors.textPrimary }]}>
                      Completar
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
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
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  keyText: { fontSize: 12, fontWeight: '700' },
  statusText: { fontSize: 12, fontWeight: '600' },
  summaryText: { fontSize: 15, fontWeight: '700' },
  mutedText: { fontSize: 13 },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnText: { fontSize: 13, fontWeight: '700' },
});
