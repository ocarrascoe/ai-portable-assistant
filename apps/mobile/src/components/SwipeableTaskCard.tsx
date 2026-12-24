import React, { useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { AppTheme } from '../theme/themes';

interface SwipeableTaskCardProps {
  theme: AppTheme;
  isDone: boolean;
  disabled?: boolean;
  onSwipeComplete: () => void;
  onSwipeDispatch: () => void;
  onSwipeDiscard: () => void;
  onSwipeTests?: () => void;
  children: React.ReactNode;
}

const ACTION_BTN_WIDTH = 68;

/**
 * Native horizontal ScrollView swipe row:
 * - Zero PanResponder conflicts with parent vertical ScrollView on iOS.
 * - Zero translucent bleed-through (actions sit beside the card, off-screen until swiped).
 * - Snaps cleanly open to reveal up to 3 tappable actions (Tests / Enviar / Cerrar).
 */
export const SwipeableTaskCard: React.FC<SwipeableTaskCardProps> = ({
  theme,
  disabled,
  onSwipeDispatch,
  onSwipeDiscard,
  onSwipeTests,
  children,
}) => {
  const { width: windowWidth } = useWindowDimensions();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [cardWidth, setCardWidth] = useState(Math.max(240, windowWidth - 32));

  const rightActionsWidth = (onSwipeTests ? 3 : 2) * ACTION_BTN_WIDTH;

  const closeAndRun = (action: () => void) => {
    scrollRef.current?.scrollTo({ x: 0, animated: true });
    action();
  };

  return (
    <View
      style={styles.outer}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== cardWidth) {
          setCardWidth(w);
        }
      }}
    >
      <ScrollView
        ref={scrollRef}
        horizontal
        bounces={false}
        directionalLockEnabled
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToOffsets={[0, rightActionsWidth]}
        snapToEnd={false}
        scrollEnabled={!disabled}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.track}
      >
        <View style={{ width: cardWidth }}>{children}</View>

        <View style={[styles.actionsRow, { width: rightActionsWidth }]}>
          {onSwipeTests ? (
            <Pressable
              onPress={() => closeAndRun(onSwipeTests)}
              disabled={disabled}
              style={[
                styles.actionBtn,
                {
                  backgroundColor: theme.colors.accentWarmSoft,
                  borderColor: theme.colors.accentWarmBorder,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Correr tests de tarea"
            >
              <Text style={[styles.actionText, { color: theme.colors.accentWarm }]}>Tests</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => closeAndRun(onSwipeDispatch)}
            disabled={disabled}
            style={[
              styles.actionBtn,
              {
                backgroundColor: theme.colors.accentPrimarySoft,
                borderColor: theme.colors.accentPrimaryBorder,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Despachar tarea"
          >
            <Text style={[styles.actionText, { color: theme.colors.accentPrimary }]}>Enviar</Text>
          </Pressable>

          <Pressable
            onPress={() => closeAndRun(onSwipeDiscard)}
            disabled={disabled}
            style={[
              styles.actionBtn,
              {
                backgroundColor: theme.colors.dangerBg,
                borderColor: theme.colors.dangerBorder,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Cerrar tarea"
          >
            <Text style={[styles.actionText, { color: theme.colors.danger }]}>Cerrar</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  outer: {
    width: '100%',
    overflow: 'hidden',
    borderRadius: 14,
  },
  track: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingLeft: 6,
    gap: 4,
  },
  actionBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  actionText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
