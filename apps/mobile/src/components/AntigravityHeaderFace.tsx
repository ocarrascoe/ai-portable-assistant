import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ENABLE_CUSTOM_MODEL_ROUTING, ENABLE_MANUAL_MODEL_SELECTOR } from '../config/featureFlags';
import { getThemedModelVisual } from '../theme/modelColors';
import { useAppTheme } from '../theme/useAppTheme';
import { AntigravityIcon, GeminiIcon, ClaudeIcon } from './icons';
import { normalizeModelTier } from './galaxy/galaxyTypes';

export interface ModelOption {
  id: string;
  name: string;
  shortLabel: string;
  badge: string;
  color: string;
}

export const REAL_ANTIGRAVITY_MODELS: ModelOption[] = [
  { id: 'helium', name: 'Gemini Helium', shortLabel: 'Helium', badge: 'Predilecto', color: '#22d3ee' },
  { id: 'hydrogen', name: 'Gemini 4 Hydrogen', shortLabel: 'Hydrogen 4', badge: 'Velocidad', color: '#38bdf8' },
  { id: 'neon', name: 'Gemini 4 Neon', shortLabel: 'Neon 4', badge: 'Razonamiento', color: '#2dd4bf' },
  { id: 'carbon', name: 'Gemini 4 Carbon', shortLabel: 'Carbon 4', badge: 'Horizonte Largo', color: '#818cf8' },
  { id: 'orchestrator', name: 'Orchestrator (Neon/Carbon)', shortLabel: 'Orchestrator', badge: 'Planificador', color: '#a855f7' },
  { id: 'argon', name: 'Gemini 4 Argon', shortLabel: 'Argon 4', badge: 'Quirurgico', color: '#c084fc' },
  { id: 'sonnet', name: 'Claude Sonnet 5.5', shortLabel: 'Sonnet 5.5', badge: 'Diseno y UI', color: '#fb923c' },
  { id: 'opus', name: 'Claude Opus 5.5', shortLabel: 'Opus 5.5', badge: 'Arquitectura', color: '#f43f5e' },
  { id: 'flash', name: 'Gemini 3.8 Flash', shortLabel: 'Flash 3.8', badge: 'Rapido', color: '#64748b' },
];

export const SELECTABLE_ANTIGRAVITY_MODELS: ModelOption[] = ENABLE_CUSTOM_MODEL_ROUTING
  ? REAL_ANTIGRAVITY_MODELS
  : REAL_ANTIGRAVITY_MODELS.filter((m) => m.id !== 'orchestrator');

export const renderModelGlyph = (modelId: string, size: number = 13, color?: string) => {
  const norm = normalizeModelTier(modelId);
  if (norm === 'sonnet' || norm === 'opus') {
    const defaultCol = norm === 'opus' ? '#f43f5e' : '#fb923c';
    return <ClaudeIcon size={size} color={color || defaultCol} />;
  }
  const found = REAL_ANTIGRAVITY_MODELS.find((m) => m.id === norm);
  return <GeminiIcon size={size} color={color || found?.color || '#38bdf8'} />;
};

interface Props {
  selectedModel: string;
  onPressModel?: () => void;
  isRunning?: boolean;
}

export const AntigravityHeaderFace: React.FC<Props> = ({
  selectedModel, onPressModel, isRunning = false,
}) => {
  const appTheme = useAppTheme();
  const norm = normalizeModelTier(selectedModel);
  const model = REAL_ANTIGRAVITY_MODELS.find((m) => m.id === norm) || REAL_ANTIGRAVITY_MODELS[0];
  const visual = getThemedModelVisual(model.id, appTheme);

  if (!ENABLE_MANUAL_MODEL_SELECTOR) {
    const statusColor = isRunning ? appTheme.planet.activeColor : appTheme.colors.accentPrimary;
    const statusBg = isRunning ? appTheme.colors.accentWarmSoft : appTheme.colors.accentPrimarySoft;
    const statusBorder = isRunning ? appTheme.colors.accentWarmBorder : appTheme.colors.accentPrimaryBorder;
    return (
      <TouchableOpacity
        style={styles.container}
        activeOpacity={onPressModel ? 0.75 : 1}
        disabled={!onPressModel}
        onPress={onPressModel}
        accessibilityRole="button"
        accessibilityLabel={isRunning ? 'Agente Antigravity en ejecucion' : 'Agente Antigravity en espera'}
      >
        <View style={[styles.avatarCore, { backgroundColor: appTheme.planet.orbHeadBg, borderColor: statusColor, shadowColor: statusColor }]}>
          <AntigravityIcon size={14} color={statusColor} glow={isRunning} />
        </View>
        <View style={[styles.modelPill, { borderColor: statusBorder, backgroundColor: statusBg }]}>
          <Text style={[styles.modelText, { color: statusColor }]}>
            {isRunning ? 'Antigravity · Activo' : 'Antigravity · Auto'}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      style={styles.container} activeOpacity={0.75} onPress={onPressModel}
      accessibilityRole="button" accessibilityLabel={`Modelo activo: ${model.name}. Toca para cambiar.`}
    >
      <View style={[styles.avatarCore, { backgroundColor: appTheme.planet.orbHeadBg, borderColor: visual.color, shadowColor: visual.color }]}>
        <View style={styles.deltaEyesRow}>
          <Svg width={9} height={8} viewBox="0 0 14 12">
            <Path d="M7 11L1 1H13L7 11Z" fill={visual.color} />
          </Svg>
          <Svg width={9} height={8} viewBox="0 0 14 12">
            <Path d="M7 11L1 1H13L7 11Z" fill={visual.color} />
          </Svg>
        </View>
        <View style={[styles.energyDot, { backgroundColor: isRunning ? appTheme.planet.speakingColor : visual.color }]} />
      </View>

      <View style={[styles.modelPill, { borderColor: visual.borderColor, backgroundColor: visual.softBg }]}>
        {renderModelGlyph(model.id, 12, visual.color)}
        <Text style={[styles.modelText, { color: visual.color }]}>{model.shortLabel}</Text>
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatarCore: {
    width: 32, height: 32, borderRadius: 16, backgroundColor: '#090d16',
    borderWidth: 1.6, alignItems: 'center', justifyContent: 'center', gap: 3,
    shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.85, shadowRadius: 7, elevation: 6,
  },
  deltaEyesRow: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  energyDot: { width: 4, height: 4, borderRadius: 2, opacity: 0.9 },
  modelPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 8, paddingVertical: 3.5, borderRadius: 11, borderWidth: 1,
  },
  modelText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.2 },
});
