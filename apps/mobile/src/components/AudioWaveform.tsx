import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface AudioWaveformProps {
  active?: boolean;
  barCount?: number;
  minHeight?: number;
  maxHeight?: number;
  showStatusText?: boolean;
  activeColor?: string;
  idleColor?: string;
  layout?: 'row' | 'column';
}

export const AudioWaveform: React.FC<AudioWaveformProps> = ({
  active = true,
  barCount = 7,
  minHeight = 4,
  maxHeight = 18,
  showStatusText = true,
  activeColor = '#22c55e',
  idleColor = '#64748b',
  layout = 'row',
}) => {
  const [level, setLevel] = useState<number>(0);
  const [rawDb, setRawDb] = useState<number>(-160);

  useEffect(() => {
    if (!active) {
      setLevel(0);
      setRawDb(-160);
      return;
    }

    let phase = 0;
    const timer = setInterval(() => {
      phase += 0.6;
      const next = 0.35 + 0.45 * Math.abs(Math.sin(phase));
      setLevel(next);
      setRawDb(-28 + Math.round(next * 18));
    }, 120);

    return () => {
      clearInterval(timer);
    };
  }, [active]);

  const multipliers = [0.45, 0.75, 1.0, 1.35, 1.0, 0.75, 0.45];
  const isVoiceDetected = level > 0.12;

  const isRow = layout === 'row' && barCount > 0 && showStatusText;

  return (
    <View style={[styles.container, isRow && styles.rowContainer]}>
      {barCount > 0 && (
        <View style={styles.barsContainer}>
          {Array.from({ length: barCount }).map((_, i) => {
            const mult = multipliers[i % multipliers.length];
            const dynamicHeight = Math.max(
              minHeight,
              Math.min(maxHeight, minHeight + (maxHeight - minHeight) * level * mult)
            );

            return (
              <View
                key={i}
                style={[
                  styles.bar,
                  {
                    height: dynamicHeight,
                    backgroundColor: isVoiceDetected ? activeColor : idleColor,
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {showStatusText && (
        <View style={styles.statusRow}>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: isVoiceDetected ? '#22c55e' : '#f59e0b' },
            ]}
          />
          <Text
            style={[
              styles.statusText,
              { color: isVoiceDetected ? '#ffffff' : '#cbd5e1' },
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {isVoiceDetected
              ? 'Voz detectada'
              : rawDb > -60
              ? 'Habla más cerca'
              : 'Escuchando...'}
          </Text>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  rowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
  },
  barsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3.5,
    height: 22,
  },
  bar: {
    width: 3.5,
    borderRadius: 2,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
});
