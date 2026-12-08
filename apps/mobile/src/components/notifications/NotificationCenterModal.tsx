import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AipaBrokerClient, NotificationHistoryEntry } from '../../api/aipaClient';
import { AppTheme } from '../../theme/themes';
import { theme } from '../../theme/tokens';
import { useThemedStyles } from '../../theme/useAppTheme';
import type { SessionPendingApproval } from '../ApprovalsView';
import { ModalCloseButton } from '../ui/ModalCloseButton';
import type { UnreadConversationItem } from '../UnreadGloboStack';

interface Props {
  visible: boolean;
  client: AipaBrokerClient | null;
  localUnread: UnreadConversationItem[];
  pendingApprovals: SessionPendingApproval[];
  busy: boolean;
  onRespondApproval: (sessionId: string, interactionId: string, approved: boolean) => Promise<void>;
  onOpenConversation: (conversationId: string) => void;
  onMarkSeenLocal: (conversationId: string) => void;
  onClose: () => void;
}

const fmtTime = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export const NotificationCenterModal: React.FC<Props> = ({
  visible,
  client,
  localUnread,
  pendingApprovals,
  busy,
  onRespondApproval,
  onOpenConversation,
  onMarkSeenLocal,
  onClose,
}) => {
  const insets = useSafeAreaInsets();
  const { styles: s, appTheme } = useThemedStyles(createNotificationStyles);
  const [items, setItems] = useState<NotificationHistoryEntry[]>([]);
  const [filter, setFilter] = useState<'all' | 'completion' | 'waiting_interaction'>('all');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    try {
      const data = await client.getNotificationHistory(50);
      const serverItems = data.items;
      const seenIds = new Set(serverItems.map((i) => i.conversation_id));
      const mergedLocal: NotificationHistoryEntry[] = localUnread
        .filter((u) => !seenIds.has(u.id))
        .map((u) => ({
          id: `local-${u.id}`,
          conversation_id: u.id,
          title: u.title,
          workspace: u.workspace,
          kind: 'completion',
          summary: u.summary,
          created_at: new Date(u.completedAt).toISOString(),
          read: false,
        }));
      setItems([...mergedLocal, ...serverItems]);
    } catch {
      setItems(
        localUnread.map((u) => ({
          id: `local-${u.id}`,
          conversation_id: u.id,
          title: u.title,
          workspace: u.workspace,
          kind: 'completion',
          summary: u.summary,
          created_at: new Date(u.completedAt).toISOString(),
          read: false,
        })),
      );
    } finally {
      setLoading(false);
    }
  }, [client, localUnread]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  const handleOpenItem = (item: NotificationHistoryEntry) => {
    onMarkSeenLocal(item.conversation_id);
    setItems((prev) =>
      prev.map((it) => (it.conversation_id === item.conversation_id ? { ...it, read: true } : it)),
    );
    void client?.markNotificationsRead({ conversation_id: item.conversation_id }).catch(() => {});
    onClose();
    onOpenConversation(item.conversation_id);
  };

  const handleMarkAllRead = async () => {
    setItems((prev) => prev.map((it) => ({ ...it, read: true })));
    localUnread.forEach((u) => onMarkSeenLocal(u.id));
    await client?.markNotificationsRead({}).catch(() => {});
  };

  const unreadCount = items.filter((i) => !i.read).length;
  const visibleItems = items.filter((i) => (filter === 'all' ? true : i.kind === filter));

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        style={[
          s.safe,
          { paddingTop: Platform.OS === 'android' ? insets.top : 8, paddingBottom: insets.bottom },
        ]}
      >
        <View style={s.header}>
          <View style={s.titleBox}>
            <Text style={s.title}>Actividad y Permisos</Text>
            <Text style={s.subtitle}>
              {pendingApprovals.length > 0 ? `${pendingApprovals.length} pendientes · ` : ''}
              {items.length} eventos · {unreadCount} sin leer
            </Text>
          </View>
          <View style={s.headerActions}>
            {unreadCount > 0 ? (
              <TouchableOpacity style={s.readAllBtn} onPress={() => void handleMarkAllRead()}>
                <Text style={s.readAllText}>Todo leido</Text>
              </TouchableOpacity>
            ) : null}
            <ModalCloseButton onPress={onClose} label="Cerrar centro de actividad" />
          </View>
        </View>

        <View style={s.filterRow}>
          {(
            [
              ['all', 'Todas'],
              ['completion', 'Resultados'],
              ['waiting_interaction', 'Pendientes'],
            ] as const
          ).map(([id, lbl]) => (
            <TouchableOpacity
              key={id}
              style={[s.chip, filter === id && s.chipActive]}
              onPress={() => setFilter(id)}
            >
              <Text style={[s.chipText, filter === id && s.chipTextActive]}>{lbl}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <ScrollView
          style={s.list}
          contentContainerStyle={s.listContent}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => void load()}
              tintColor={appTheme.colors.accentPrimary}
            />
          }
        >
          {pendingApprovals.length > 0 ? (
            <View style={s.pendingBlock}>
              <Text style={s.pendingHeading}>Requieren tu aprobacion ahora</Text>
              {pendingApprovals.map(({ session, interaction }) => (
                <View key={`${session.id}-${interaction.id}`} style={s.pendingCard}>
                  <Text style={s.itemTitle} numberOfLines={1}>
                    {session.title} · {interaction.risk_level}
                  </Text>
                  <Text style={s.itemSummary}>{interaction.title}</Text>
                  {interaction.command ? (
                    <Text style={s.commandPreview} numberOfLines={2}>
                      {interaction.command}
                    </Text>
                  ) : null}
                  <View style={s.approvalActions}>
                    <TouchableOpacity
                      disabled={busy}
                      onPress={() => void onRespondApproval(session.id, interaction.id, false)}
                      style={s.denyBtn}
                    >
                      <Text style={s.denyText}>Denegar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={busy}
                      onPress={() => void onRespondApproval(session.id, interaction.id, true)}
                      style={s.approveBtn}
                    >
                      <Text style={s.approveText}>Aprobar</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {loading && visibleItems.length === 0 ? (
            <View style={s.center}>
              <ActivityIndicator color={appTheme.colors.accentPrimary} />
            </View>
          ) : visibleItems.length === 0 ? (
            <View style={s.center}>
              <Text style={s.emptyTitle}>Sin notificaciones recientes</Text>
              <Text style={s.emptySub}>
                Aqui se guardaran las respuestas completadas y alertas de permisos para reabrirlas cuando quieras.
              </Text>
            </View>
          ) : (
            visibleItems.map((item) => {
              const isWait = item.kind === 'waiting_interaction';
              const badgeColor = isWait
                ? appTheme.colors.accentWarm
                : appTheme.colors.accentPrimary;
              const badgeBg = isWait
                ? appTheme.colors.accentWarmSoft
                : appTheme.colors.accentPrimarySoft;
              const badgeBorder = isWait
                ? appTheme.colors.accentWarmBorder
                : appTheme.colors.accentPrimaryBorder;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[s.card, !item.read && s.cardUnread]}
                  activeOpacity={0.78}
                  onPress={() => handleOpenItem(item)}
                >
                  <View style={s.cardTop}>
                    <View style={s.tagGroup}>
                      {!item.read ? <View style={s.unreadDot} /> : null}
                      <View
                        style={[
                          s.kindBadge,
                          { borderColor: badgeBorder, backgroundColor: badgeBg },
                        ]}
                      >
                        <Text style={[s.kindText, { color: badgeColor }]}>
                          {isWait ? 'Permiso / Pregunta' : 'Resultado'}
                        </Text>
                      </View>
                      <Text style={s.wsText} numberOfLines={1}>
                        {item.workspace}
                      </Text>
                    </View>
                    <Text style={s.timeText}>{fmtTime(item.created_at)}</Text>
                  </View>
                  <Text style={s.itemTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  {item.summary ? (
                    <Text style={s.itemSummary} numberOfLines={3}>
                      {item.summary}
                    </Text>
                  ) : null}
                  <Text style={s.openHint}>Abrir conversacion</Text>
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      </View>
    </Modal>
  );
};

const createNotificationStyles = (t: AppTheme) => ({
  safe: { flex: 1, backgroundColor: t.colors.bgModal },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.colors.borderSubtle,
    gap: 8,
  },
  titleBox: { flex: 1, minWidth: 0 },
  title: { color: t.colors.textPrimary, fontSize: 17, fontWeight: '700' as const },
  subtitle: { color: t.colors.textSecondary, fontSize: 12, marginTop: 2 },
  headerActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 },
  readAllBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
    justifyContent: 'center' as const,
    backgroundColor: t.colors.accentPrimarySoft,
    borderWidth: 1,
    borderColor: t.colors.accentPrimaryBorder,
  },
  readAllText: { color: t.colors.accentPrimary, fontSize: 12, fontWeight: '700' as const },
  filterRow: { flexDirection: 'row' as const, gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: t.colors.bgCard,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
  },
  chipActive: { backgroundColor: t.colors.activeChipBg, borderColor: t.colors.activeChipBorder },
  chipText: { color: t.colors.textSecondary, fontSize: 12, fontWeight: '600' as const },
  chipTextActive: { color: t.colors.activeChipText, fontWeight: '700' as const },
  list: { flex: 1 },
  listContent: { padding: 16, gap: 10, paddingBottom: 32 },
  pendingBlock: { gap: 8, marginBottom: 6 },
  pendingHeading: {
    color: t.colors.accentWarm,
    fontSize: 11.5,
    fontWeight: '800' as const,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.5,
  },
  pendingCard: {
    backgroundColor: t.colors.accentWarmSoft,
    borderRadius: theme.radii.card,
    padding: 13,
    borderWidth: 1,
    borderColor: t.colors.accentWarmBorder,
    gap: 6,
  },
  commandPreview: {
    color: t.colors.textPrimary,
    backgroundColor: t.colors.bgSheet,
    borderRadius: 8,
    padding: 8,
    fontSize: 11.5,
    fontFamily: 'Menlo',
  },
  approvalActions: { flexDirection: 'row' as const, justifyContent: 'flex-end' as const, gap: 8 },
  denyBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: t.colors.dangerBg,
    borderWidth: 1,
    borderColor: t.colors.dangerBorder,
  },
  denyText: { color: t.colors.danger, fontSize: 12, fontWeight: '700' as const },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: t.colors.accentPrimary,
  },
  approveText: { color: t.planet.badgeTextColor, fontSize: 12, fontWeight: '700' as const },
  card: {
    backgroundColor: t.colors.bgCard,
    borderRadius: theme.radii.card,
    padding: 14,
    borderWidth: 1,
    borderColor: t.colors.borderSubtle,
    gap: 6,
  },
  cardUnread: { borderColor: t.colors.accentPrimaryBorder, backgroundColor: t.colors.bgElevated },
  cardTop: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 8,
  },
  tagGroup: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  kindBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1 },
  kindText: { fontSize: 10.5, fontWeight: '700' as const },
  wsText: { color: t.colors.textSecondary, fontSize: 11, fontWeight: '600' as const, flexShrink: 1 },
  timeText: { color: t.colors.textMuted, fontSize: 11, fontWeight: '600' as const },
  unreadDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: t.colors.accentPrimary },
  itemTitle: { color: t.colors.textPrimary, fontSize: 14.5, fontWeight: '700' as const },
  itemSummary: { color: t.colors.textSecondary, fontSize: 12.5, lineHeight: 18 },
  openHint: { color: t.colors.accentPrimary, fontSize: 11.5, fontWeight: '600' as const, marginTop: 2 },
  center: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, padding: 28 },
  emptyTitle: { color: t.colors.textPrimary, fontSize: 15.5, fontWeight: '700' as const, marginBottom: 4 },
  emptySub: {
    color: t.colors.textSecondary,
    fontSize: 12.5,
    textAlign: 'center' as const,
    lineHeight: 18,
  },
});
