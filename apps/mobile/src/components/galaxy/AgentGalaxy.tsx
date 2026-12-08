import React from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { FaceState } from '../../types/aipa';
import { AnimatedFace } from '../AnimatedFace';
import { UnreadConversationItem } from '../UnreadGloboStack';
import { GalaxyOrbitalRing } from './GalaxyOrbitalRing';
import { OrbitalBeam } from './OrbitalBeam';
import { OrbitalFace } from './OrbitalFace';
import { getSizeForRole, OrbitalAgentItem, OrbitalLinkItem } from './galaxyTypes';

interface Props {
  satellites: OrbitalAgentItem[];
  links?: OrbitalLinkItem[];
  jarvisState: FaceState;
  jarvisStatusMessage?: string;
  jarvisSize: number;
  personalOnline?: boolean;
  onPressInJarvis?: () => void;
  onPressOutJarvis?: () => void;
  onCancelJarvis?: () => void;
  onSelectSatellite: (agent: OrbitalAgentItem) => void;
  onSatelliteExit?: (satelliteId: string) => void;
  unreadCompletions?: UnreadConversationItem[];
  onOpenUnread?: (item: UnreadConversationItem) => void;
}

export const AgentGalaxy: React.FC<Props> = ({
  satellites, links = [], jarvisState, jarvisStatusMessage, jarvisSize, personalOnline = true,
  onPressInJarvis, onPressOutJarvis, onCancelJarvis, onSelectSatellite, onSatelliteExit,
  unreadCompletions = [], onOpenUnread,
}) => {
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const hasSatellites = satellites.length > 0;

  const maxRx = Math.max(96, width / 2 - (isLandscape ? 82 : 56));
  const orbitRx = isLandscape
    ? Math.min(Math.max(145, width * 0.27), maxRx)
    : Math.min(Math.max(112, jarvisSize * 0.65 + 22), maxRx);
  const orbitRy = isLandscape
    ? Math.min(Math.max(44, height * 0.16), 72)
    : Math.min(orbitRx * 0.88, Math.max(96, height * 0.24));

  const getOrbitalOffset = (index: number, total: number) => {
    let angleDeg = isLandscape ? 0 : -45;
    if (isLandscape) {
      if (total === 2) angleDeg = index === 0 ? 180 : 0;
      else if (total === 3) angleDeg = index === 0 ? -155 : index === 1 ? -25 : 160;
      else if (total >= 4) {
        const flank = index % 2 === 0 ? -1 : 1;
        const row = Math.floor(index / 2);
        const rows = Math.ceil(total / 2);
        const spread = rows > 1 ? -32 + (row / (rows - 1)) * 64 : 0;
        angleDeg = flank < 0 ? 180 - spread : spread;
      }
    } else {
      if (total === 2) angleDeg = index === 0 ? -145 : -35;
      else if (total === 3) angleDeg = index === 0 ? -155 : index === 1 ? -90 : -25;
      else if (total > 3) angleDeg = -175 + index * (170 / (total - 1));
    }
    const rad = (angleDeg * Math.PI) / 180;
    return { x: Math.cos(rad) * orbitRx, y: Math.sin(rad) * orbitRy };
  };

  const coordsById: Record<string, { x: number; y: number }> = { jarvis: { x: 0, y: 0 } };
  satellites.forEach((sat, idx) => { coordsById[sat.id] = getOrbitalOffset(idx, satellites.length); });

  return (
    <View style={[styles.galaxyContainer, { minHeight: isLandscape ? Math.max(150, height - 140) : 280 }]}>
      {hasSatellites ? <GalaxyOrbitalRing orbitRadius={orbitRx} orbitRy={orbitRy} /> : null}

      {satellites.map((sat) => {
        const toCoord = coordsById[sat.id];
        const fromCoord = sat.parentId && coordsById[sat.parentId] ? coordsById[sat.parentId] : coordsById.jarvis;
        if (!toCoord || (sat.role !== 'sub_orchestrator' && !sat.parentId)) return null;
        return <OrbitalBeam key={`beam-parent-${sat.id}`} from={fromCoord} to={toCoord} active={sat.state === 'WORKING'} />;
      })}

      {links.map((lnk) => {
        const fromCoord = coordsById[lnk.fromId];
        const toCoord = coordsById[lnk.toId];
        if (!fromCoord || !toCoord) return null;
        return <OrbitalBeam key={lnk.id} from={fromCoord} to={toCoord} color={lnk.color} active={lnk.active ?? true} />;
      })}

      <View style={styles.jarvisCore}>
        <AnimatedFace
          state={jarvisState} personalOnline={personalOnline} statusMessage={jarvisStatusMessage} size={jarvisSize}
          onPressIn={onPressInJarvis} onPressOut={onPressOutJarvis} onCancel={onCancelJarvis}
          unreadCompletions={unreadCompletions} onOpenUnread={onOpenUnread}
        />
      </View>

      {satellites.map((sat, idx) => {
        const offset = coordsById[sat.id] || getOrbitalOffset(idx, satellites.length);
        const satSize = Math.round(getSizeForRole(sat.role, satellites.length) * (isLandscape ? 0.85 : 1));
        return (
          <View key={sat.id} style={[styles.satellitePositioner, { transform: [{ translateX: offset.x }, { translateY: offset.y }] }]}>
            <OrbitalFace
              archetype={sat.archetype} role={sat.role} name={sat.name} workspace={sat.workspace}
              action={sat.action} state={sat.state} hasQuestion={sat.hasQuestion} model={sat.model}
              fromModel={sat.fromModel} isCompleting={sat.isCompleting}
              onExitComplete={() => onSatelliteExit?.(sat.id)} size={satSize}
              onPress={() => onSelectSatellite(sat)}
            />
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  galaxyContainer: { width: '100%', alignItems: 'center', justifyContent: 'center', position: 'relative' },
  jarvisCore: { alignItems: 'center', justifyContent: 'center', zIndex: 10 },
  satellitePositioner: { position: 'absolute', alignItems: 'center', justifyContent: 'center', zIndex: 20 },
});
