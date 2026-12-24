import React, { useMemo, useRef } from 'react';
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

const SWIPE_RIGHT_LIMIT = 96;
const SWIPE_LEFT_LIMIT = -132;
const ACTIVATE_DX = 16;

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
  const openSideRef = useRef<'none' | 'left' | 'right'>('none');

  const animateTo = (toValue: number, side: 'none' | 'left' | 'right') => {
    openSideRef.current = side;
    Animated.spring(translateX, {
      toValue,
      useNativeDriver: true,
      tension: 120,
      friction: 14,
    }).start();
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          !disabled && Math.abs(g.dx) > ACTIVATE_DX && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
        onPanResponderMove: (_, g) => {
          const base =
            openSideRef.current === 'left'
              ? SWIPE_LEFT_LIMIT
              : openSideRef.current === 'right'
                ? SWIPE_RIGHT_LIMIT
                : 0;
          const next = Math.max(
            SWIPE_LEFT_LIMIT - 20,
            Math.min(SWIPE_RIGHT_LIMIT + 20, base + g.dx),
          );
          translateX.setValue(next);
        },
        onPanResponderRelease: (_, g) => {
          if (g.dx > 52 && !isDone) {
            animateTo(0, 'none');
            onSwipeComplete();
            return;
          }
          if (g.dx < -48) {
            animateTo(SWIPE_LEFT_LIMIT, 'left');
            return;
          }
          animateTo(0, 'none');
        },
        onPanResponderTerminate: () => {
          animateTo(0, 'none');
        },
      }),
    [disabled, isDone, onSwipeComplete, translateX],
  );

  return (
    <View style={styles.wrapper}>
      <View style={styles.actionsBg}>
        <Pressable
          onPress={() => {
            animateTo(0, 'none');
            onSwipeComplete();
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
              animateTo(0, 'none');
              onSwipeDispatch();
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
              animateTo(0, 'none');
              onSwipeDiscard();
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

      <Animated.View
        style={{ transform: [{ translateX }] }}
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
  actionsBg: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'stretch',
  },
  bgLeft: {
    width: 100,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  bgRightGroup: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  bgRightBtn: {
    width: 66,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  bgText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
