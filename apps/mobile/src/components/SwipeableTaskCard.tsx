import React, { useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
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

const SWIPE_RIGHT_OPEN = 96;
const SWIPE_RIGHT_COMMIT = 148;
const SWIPE_LEFT_OPEN_2 = -136;
const SWIPE_LEFT_OPEN_3 = -204;
const ACTIVATE_DX = 8;

export const SwipeableTaskCard: React.FC<SwipeableTaskCardProps> = ({
  theme,
  isDone,
  disabled,
  onSwipeComplete,
  onSwipeDispatch,
  onSwipeDiscard,
  onSwipeTests,
  children,
}) => {
  const translateX = useRef(new Animated.Value(0)).current;
  const openSideRef = useRef<'none' | 'left' | 'right'>('none');
  const currentOffsetRef = useRef(0);
  const [showActions, setShowActions] = useState(false);

  const leftLimit = onSwipeTests ? SWIPE_LEFT_OPEN_3 : SWIPE_LEFT_OPEN_2;

  const animateTo = (
    toValue: number,
    side: 'none' | 'left' | 'right',
    after?: () => void,
  ) => {
    openSideRef.current = side;
    currentOffsetRef.current = toValue;
    if (side !== 'none') {
      setShowActions(true);
    }
    Animated.spring(translateX, {
      toValue,
      useNativeDriver: true,
      speed: 24,
      bounciness: 2,
    }).start(({ finished }) => {
      if (finished && side === 'none') {
        setShowActions(false);
      }
      if (finished && after) {
        after();
      }
    });
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponderCapture: (_, g) =>
          !disabled &&
          Math.abs(g.dx) > ACTIVATE_DX &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.15,
        onMoveShouldSetPanResponder: (_, g) =>
          !disabled &&
          Math.abs(g.dx) > ACTIVATE_DX &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.15,
        // Crucial on iOS: prevent parent ScrollView from stealing the horizontal drag.
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          translateX.stopAnimation((val) => {
            currentOffsetRef.current = val;
          });
          setShowActions(true);
        },
        onPanResponderMove: (_, g) => {
          const next = Math.max(
            leftLimit - 18,
            Math.min(SWIPE_RIGHT_COMMIT + 18, currentOffsetRef.current + g.dx),
          );
          translateX.setValue(next);
        },
        onPanResponderRelease: (_, g) => {
          const finalX = currentOffsetRef.current + g.dx;

          // Deep drag right immediately triggers Complete.
          if (!isDone && (finalX > SWIPE_RIGHT_COMMIT || (finalX > 72 && g.vx > 0.75))) {
            animateTo(0, 'none', onSwipeComplete);
            return;
          }

          // Moderate drag right locks open showing Complete button.
          if (!isDone && finalX > 44) {
            animateTo(SWIPE_RIGHT_OPEN, 'right');
            return;
          }

          // Drag left locks open showing up to 3 tappable actions.
          if (finalX < -44 || (openSideRef.current !== 'right' && g.vx < -0.45)) {
            animateTo(leftLimit, 'left');
            return;
          }

          animateTo(0, 'none');
        },
        onPanResponderTerminate: () => {
          if (openSideRef.current === 'left') {
            animateTo(leftLimit, 'left');
          } else if (openSideRef.current === 'right') {
            animateTo(SWIPE_RIGHT_OPEN, 'right');
          } else {
            animateTo(0, 'none');
          }
        },
      }),
    [disabled, isDone, leftLimit, onSwipeComplete, translateX],
  );

  return (
    <View style={styles.wrapper}>
      {showActions ? (
        <View style={[styles.actionsBg, { backgroundColor: theme.colors.bgModal }]}>
          <Pressable
            onPress={() => {
              animateTo(0, 'none', onSwipeComplete);
            }}
            disabled={disabled || isDone}
            style={[
              styles.bgLeft,
              { backgroundColor: theme.colors.activeChipBg, opacity: isDone ? 0.45 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Completar tarea"
          >
            <Text style={[styles.bgText, { color: theme.colors.activeChipText }]}>
              {isDone ? 'Hecha' : 'Completar'}
            </Text>
          </Pressable>

          <View style={styles.bgRightGroup}>
            {onSwipeTests ? (
              <Pressable
                onPress={() => {
                  animateTo(0, 'none', onSwipeTests);
                }}
                disabled={disabled}
                style={[styles.bgRightBtn, { backgroundColor: theme.colors.accentWarmSoft }]}
                accessibilityRole="button"
                accessibilityLabel="Correr tests de tarea"
              >
                <Text style={[styles.bgText, { color: theme.colors.accentWarm }]}>Tests</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => {
                animateTo(0, 'none', onSwipeDispatch);
              }}
              disabled={disabled}
              style={[styles.bgRightBtn, { backgroundColor: theme.colors.accentPrimarySoft }]}
              accessibilityRole="button"
              accessibilityLabel="Despachar tarea"
            >
              <Text style={[styles.bgText, { color: theme.colors.accentPrimary }]}>Enviar</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                animateTo(0, 'none', onSwipeDiscard);
              }}
              disabled={disabled}
              style={[styles.bgRightBtn, { backgroundColor: theme.colors.dangerBg }]}
              accessibilityRole="button"
              accessibilityLabel="Cerrar tarea"
            >
              <Text style={[styles.bgText, { color: theme.colors.danger }]}>Cerrar</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <Animated.View
        style={[
          styles.foreground,
          { backgroundColor: theme.colors.bgModal, transform: [{ translateX }] },
        ]}
        {...panResponder.panHandlers}
      >
        {children}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 14,
  },
  foreground: {
    borderRadius: 14,
  },
  actionsBg: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'stretch',
    borderRadius: 14,
    overflow: 'hidden',
  },
  bgLeft: {
    width: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  bgRightGroup: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  bgRightBtn: {
    width: 68,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  bgText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
