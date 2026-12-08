import React from 'react';
import { TouchableOpacity, View } from 'react-native';
import { theme } from '../../theme/tokens';
import { useThemedStyles } from '../../theme/useAppTheme';
import { CloseIcon } from '../icons';

interface Props {
  onPress: () => void;
  label?: string;
}

export const ModalCloseButton: React.FC<Props> = ({ onPress, label = 'Cerrar modal' }) => {
  const { styles, appTheme } = useThemedStyles((t) => ({
    touchZone: {
      minWidth: theme.touch.minTarget,
      minHeight: theme.touch.minTarget,
      alignItems: 'center',
      justifyContent: 'center',
    },
    circle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: t.colors.dangerBg,
      borderWidth: 1,
      borderColor: t.colors.dangerBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
  }));

  return (
    <TouchableOpacity
      onPress={onPress}
      style={styles.touchZone}
      activeOpacity={0.7}
      hitSlop={theme.touch.hitSlop}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View style={styles.circle}>
        <CloseIcon size={13} color={appTheme.colors.danger} />
      </View>
    </TouchableOpacity>
  );
};
