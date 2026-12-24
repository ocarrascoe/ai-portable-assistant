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
  children: React.ReactNode;
}

const SWIPE_RIGHT_LIMIT = 104;
const SWIPE_LEFT_LIMIT = -136;
const ACTIVATE_DX = 10;

export const SwipeableTaskCard: React.FC<SwipeableTaskCardProps> = ({
  theme,
  isDone,
  disabled,
  onSwipeComplete,
  onSwipeDispatch,
  onSwipeDiscard,
  children,
}) => {
  const translateX = useRef(new Animated.Value(0)).current;
  const openSideRef = useRef<'none' | 'left'>('none');
  const [showActions, setShowActions] = useState(false);

  const animateTo = (toValue: number, side: 'none' | 'left', after?: () => void) => {
    openSideRef.current = side;
    if (side !== 'none') {
      setShowActions(true);
    }
    Animated.spring(translateX, {
      toValue,
      useNativeDriver: true,
      speed: 22,
      bounciness: 3,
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
        onMoveShouldSetPanResponderCapture: (_, g) =>
          !disabled && Math.abs(g.dx) > ACTIVATE_DX && Math.abs(g.dx) > Math.abs(g.dy) * 1.3,
        onMoveShouldSetPanResponder: (_, g) =>
          !disabled && Math.abs(g.dx) > ACTIVATE_DX && Math.abs(g.dx) > Math.abs(g.dy) * 1.3,
        onPanResponderGrant: () => {
          setShowActions(true);
        },
        onPanResponderMove: (_, g) => {
          const base = openSideRef.current === 'left' ? SWIPE_LEFT_LIMIT : 0;
          const next = Math.max(
            SWIPE_LEFT_LIMIT - 16,
            Math.min(SWIPE_RIGHT_LIMIT + 16, base + g.dx),
          );
          translateX.setValue(next);
        },
        onPanResponderRelease: (_, g) => {
          if (openSideRef.current === 'left') {
            if (g.dx > 28 || g.vx > 0.25) {
              animateTo(0, 'none');
            } else {
              animateTo(SWIPE_LEFT_LIMIT, 'left');
            }
            return;
          }
          if ((g.dx > 56 || g.vx > 0.4) && !isDone) {
            animateTo(0, 'none', onSwipeComplete);
            return;
          }
          if (g.dx < -38 || g.vx < -0.35) {
            animateTo(SWIPE_LEFT_LIMIT, 'left');
            return;
          }
          animateTo(0, 'none');
        },
        onPanResponderTerminate: () => {
          if (openSideRef.current === 'left') {
            animateTo(SWIPE_LEFT_LIMIT, 'left');
          } else {
            animateTo(0, 'none');
          }
        },
      }),
    [disabled, isDone, onSwipeComplete, translateX],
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
    width: 104,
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
