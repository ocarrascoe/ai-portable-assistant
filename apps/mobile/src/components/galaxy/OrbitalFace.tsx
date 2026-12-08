import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ENABLE_MANUAL_MODEL_SELECTOR } from '../../config/featureFlags';
import { useProfileStore } from '../../store/useProfileStore';
import { computeAnimationBudget } from '../../theme/batterySaverPolicy';
import { getThemedModelVisual } from '../../theme/modelColors';
import { useAppTheme } from '../../theme/useAppTheme';
import { GeminiIcon, ClaudeIcon, AntigravityIcon } from '../icons';
import { AgentArchetype, AgentHierarchyRole, normalizeModelTier, shortModelLabel } from './galaxyTypes';
import { FaceState } from '../../types/aipa';

interface Props {
  archetype: AgentArchetype;
  role?: AgentHierarchyRole;
  name: string;
  workspace: string;
  action: string;
  state?: FaceState;
  hasQuestion?: boolean;
  model?: string;
  fromModel?: string;
  size?: number;
  isCompleting?: boolean;
  onExitComplete?: () => void;
  onPress: () => void;
}

export const OrbitalFace: React.FC<Props> = ({
  role, name, workspace, action, state, hasQuestion = false, model, fromModel, size = 66,
  isCompleting = false, onExitComplete, onPress,
}) => {
  const appTheme = useAppTheme();
  const batterySaverMode = useProfileStore((st) => st.batterySaverMode);
  const isAppActive = useProfileStore((st) => st.isAppActive);
  const hasActiveAgents = useProfileStore((st) => st.hasActiveAgents);
  const budget = useMemo(
    () => computeAnimationBudget({ mode: batterySaverMode, isAppActive, hasActiveAgents, faceState: state }),
    [batterySaverMode, isAppActive, hasActiveAgents, state],
  );
  const blinkAnim = useRef(new Animated.Value(1)).current;
  const floatAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const opacityAnim = useRef(new Animated.Value(1)).current;
  const exitFloatAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!budget.animateOrbital) {
      blinkAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(2500 + Math.random() * 2000),
        Animated.timing(blinkAnim, { toValue: 0.1, duration: 100, useNativeDriver: true }),
        Animated.timing(blinkAnim, { toValue: 1, duration: 130, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [blinkAnim, budget.animateOrbital]);

  useEffect(() => {
    if (!budget.animateOrbital) {
      floatAnim.setValue(0);
      return;
    }
    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, { toValue: -4, duration: 1800, useNativeDriver: true }),
        Animated.timing(floatAnim, { toValue: 4, duration: 1800, useNativeDriver: true }),
      ])
    );
    floatLoop.start();
    return () => floatLoop.stop();
  }, [floatAnim, budget.animateOrbital]);

  useEffect(() => {
    if (isCompleting) {
      Animated.parallel([
        Animated.sequence([
          Animated.timing(scaleAnim, { toValue: 1.18, duration: 250, useNativeDriver: true }),
          Animated.timing(scaleAnim, { toValue: 0.05, duration: 550, useNativeDriver: true }),
        ]),
        Animated.timing(opacityAnim, { toValue: 0, duration: 800, useNativeDriver: true }),
        Animated.timing(exitFloatAnim, { toValue: -32, duration: 800, useNativeDriver: true }),
      ]).start(() => onExitComplete?.());
    }
  }, [isCompleting, onExitComplete, opacityAnim, scaleAnim, exitFloatAnim]);

  const tier = normalizeModelTier(model);
  const fromTier = fromModel ? normalizeModelTier(fromModel) : undefined;
  const isClaude = tier === 'sonnet' || tier === 'opus';
  const isSubOrchestrator = role === 'sub_orchestrator';
  const isWorking = state === 'WORKING' || (action && action.trim().length > 0 && !isCompleting);

  const glowColor = isCompleting
    ? appTheme.planet.speakingColor
    : hasQuestion
    ? appTheme.planet.waitingColor
    : isWorking
    ? appTheme.planet.activeColor
    : appTheme.planet.ringColor;
  const modelColor = isCompleting
    ? appTheme.planet.speakingColor
    : hasQuestion
    ? appTheme.planet.waitingColor
    : isWorking
    ? appTheme.planet.activeColor
    : ENABLE_MANUAL_MODEL_SELECTOR
    ? getThemedModelVisual(tier, appTheme).color
    : appTheme.planet.ringColor;
  const modelShort = isCompleting
    ? 'Hecho'
    : hasQuestion
    ? 'Pregunta'
    : !ENABLE_MANUAL_MODEL_SELECTOR
    ? (isWorking ? 'Activo' : 'En espera')
    : fromTier && fromTier !== tier
    ? `${shortModelLabel(fromTier)} -> ${shortModelLabel(tier)}`
    : shortModelLabel(tier);
  const displayAction = isCompleting ? 'Tarea completada' : action;
  const agentBadgeLabel = (workspace && workspace !== 'Workspace' ? workspace : name || 'Agente')
    .replace(/^file:\/\/\/?.*?\//, '')
    .trim();

  return (
    <Animated.View style={[
      styles.wrapper,
      { opacity: opacityAnim, transform: [{ translateY: Animated.add(floatAnim, exitFloatAnim) }, { scale: scaleAnim }] },
    ]}>
      <View style={[styles.modelPill, { borderColor: `${modelColor}55`, backgroundColor: appTheme.colors.bgPill }]}>
        {!ENABLE_MANUAL_MODEL_SELECTOR || isCompleting
          ? <AntigravityIcon size={9} color={modelColor} />
          : isClaude
          ? <ClaudeIcon size={9} color={modelColor} />
          : <GeminiIcon size={9} color={modelColor} />}
        <Text style={[styles.modelText, { color: modelColor }]}>{modelShort}</Text>
      </View>
      <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={styles.touchArea}>
        <View style={[
          styles.orbHead,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: appTheme.planet.orbHeadBg,
            borderColor: glowColor,
            shadowColor: glowColor,
          },
          isSubOrchestrator && styles.subOrchestratorHalo,
        ]}>
          <Animated.View style={[styles.deltaEyesRow, { transform: [{ scaleY: blinkAnim }] }]}>
            <Svg width={13} height={11} viewBox="0 0 14 12"><Path d="M7 11L1 1H13L7 11Z" fill={glowColor} /></Svg>
            <Svg width={13} height={11} viewBox="0 0 14 12"><Path d="M7 11L1 1H13L7 11Z" fill={glowColor} /></Svg>
          </Animated.View>
          <View style={[styles.microMouth, { backgroundColor: glowColor }]} />
        </View>
      </TouchableOpacity>
      {displayAction ? (
        <View style={[
          styles.actionPill,
          {
            backgroundColor: appTheme.planet.actionPillBg,
            borderColor: isCompleting ? appTheme.colors.accentPrimaryBorder : appTheme.colors.borderSubtle,
          },
        ]}>
          <View style={styles.agentTagRow}>
            <View style={[styles.agentDot, { backgroundColor: glowColor }]} />
            <Text style={[styles.agentTagText, { color: glowColor }]} numberOfLines={1}>
              {agentBadgeLabel.toUpperCase()}
            </Text>
          </View>
          <Text style={[styles.actionText, { color: isCompleting ? appTheme.planet.speakingColor : appTheme.colors.textSecondary }]} numberOfLines={2}>
            {displayAction}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrapper: { alignItems: 'center', justifyContent: 'center' },
  touchArea: { alignItems: 'center', justifyContent: 'center' },
  modelPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 9, borderWidth: 1, marginBottom: 5,
  },
  modelText: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.1 },
  orbHead: {
    backgroundColor: '#0a0d14', borderWidth: 2, alignItems: 'center', justifyContent: 'center', gap: 7,
    shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.85, shadowRadius: 10, elevation: 8,
  },
  subOrchestratorHalo: { borderWidth: 3, shadowRadius: 16 },
  deltaEyesRow: { flexDirection: 'row', gap: 9, alignItems: 'center' },
  microMouth: { width: 12, height: 2.5, borderRadius: 1.5, opacity: 0.85 },
  actionPill: {
    marginTop: 6, maxWidth: 130, paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: 8, backgroundColor: 'rgba(9, 12, 18, 0.92)', borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)', alignItems: 'center', gap: 2,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.6, shadowRadius: 4, elevation: 4,
  },
  agentTagRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 1 },
  agentDot: { width: 4.5, height: 4.5, borderRadius: 2.25 },
  agentTagText: { fontSize: 8.5, fontWeight: '800', letterSpacing: 0.5 },
  actionText: { fontSize: 9.5, fontWeight: '600', color: '#cbd5e1', textAlign: 'center', lineHeight: 12.5 },
});
