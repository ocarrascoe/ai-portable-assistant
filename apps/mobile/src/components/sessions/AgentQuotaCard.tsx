import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { QuotaResponse } from '../../api/aipaClient';
import { useAppTheme } from '../../theme/useAppTheme';
import { RefreshIcon } from '../icons';

interface Props {
  quota: QuotaResponse | null;
  loading?: boolean;
  onRefresh?: () => void;
}

export const AgentQuotaCard: React.FC<Props> = ({ quota, loading = false, onRefresh }) => {
  const appTheme = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  if (!quota?.available || quota.models.length === 0) return null;

  const findModel = (needle: string) =>
    quota.models.find((m) => m.id.toLowerCase().includes(needle));
  const hydrogen = findModel('hydrogen') ?? quota.models[0];
  const argon = findModel('argon');
  const claude = findModel('sonnet') ?? findModel('opus');

  const barColor = (pct: number) => {
    if (pct < 25) return appTheme.colors.danger;
    if (pct < 60) return appTheme.colors.accentWarm;
    return appTheme.colors.accentPrimary;
  };

  return (
    <View
      style={[
        s.container,
        { backgroundColor: appTheme.colors.bgCard, borderColor: appTheme.colors.borderSubtle },
      ]}
    >
      <TouchableOpacity
        style={s.summaryRow}
        activeOpacity={0.75}
        onPress={() => setExpanded((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel="Mostrar cuotas de modelos"
      >
        <Text style={[s.summaryText, { color: appTheme.colors.textSecondary }]} numberOfLines={1}>
          Hydrogen <Text style={{ color: barColor(hydrogen.remaining_percent), fontWeight: '800' }}>{hydrogen.remaining_percent}%</Text>
          {argon ? (
            <>
              {'  ·  '}Argon <Text style={{ color: barColor(argon.remaining_percent), fontWeight: '800' }}>{argon.remaining_percent}%</Text>
            </>
          ) : null}
          {claude ? (
            <>
              {'  ·  '}Claude <Text style={{ color: barColor(claude.remaining_percent), fontWeight: '800' }}>{claude.remaining_percent}%</Text>
            </>
          ) : null}
        </Text>
        <Text style={[s.toggleText, { color: appTheme.colors.textMuted }]}>
          {expanded ? 'Ocultar' : 'Cuota'}
        </Text>
      </TouchableOpacity>

      {expanded ? (
        <View style={[s.expanded, { borderTopColor: appTheme.colors.borderSubtle }]}>
          <View style={s.planRow}>
            <Text style={[s.planLabel, { color: appTheme.colors.textPrimary }]}>
              Plan {quota.plan_name || 'Activo'}
            </Text>
            {onRefresh ? (
              <TouchableOpacity onPress={onRefresh} style={s.refreshBtn} activeOpacity={0.7}>
                <RefreshIcon size={13} color={appTheme.colors.accentPrimary} />
                <Text style={[s.refreshText, { color: appTheme.colors.accentPrimary }]}>
                  {loading ? '...' : 'Actualizar'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {quota.models.map((model) => (
            <View key={model.id} style={s.modelRow}>
              <View style={s.modelMeta}>
                <Text style={[s.modelName, { color: appTheme.colors.textPrimary }]} numberOfLines={1}>
                  {model.name}
                  {model.reset_in_human ? ` · Reset ${model.reset_in_human}` : ''}
                </Text>
                <Text style={[s.modelPct, { color: barColor(model.remaining_percent) }]}>
                  {model.remaining_percent}%
                </Text>
              </View>
              <View style={[s.track, { backgroundColor: appTheme.colors.bgElevated }]}>
                <View
                  style={[
                    s.fill,
                    {
                      width: `${Math.max(4, Math.min(100, model.remaining_percent))}%`,
                      backgroundColor: barColor(model.remaining_percent),
                    },
                  ]}
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
};

const s = StyleSheet.create({
  container: {
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 4,
    overflow: 'hidden',
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  summaryText: { flex: 1, fontSize: 12, fontWeight: '600' },
  toggleText: { fontSize: 11.5, fontWeight: '700' },
  expanded: { borderTopWidth: 1, padding: 12, gap: 8 },
  planRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  planLabel: { fontSize: 12.5, fontWeight: '700' },
  refreshBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 },
  refreshText: { fontSize: 12, fontWeight: '700' },
  modelRow: { gap: 4 },
  modelMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  modelName: { flex: 1, fontSize: 11.5 },
  modelPct: { fontSize: 11.5, fontWeight: '800' },
  track: { height: 5, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
});
