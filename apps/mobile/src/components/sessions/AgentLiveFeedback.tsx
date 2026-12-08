import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';

interface Props {
  isRunning: boolean;
  currentAction: string | null;
}

export const AgentLiveFeedback: React.FC<Props> = ({ isRunning, currentAction }) => {
  const appTheme = useAppTheme();
  if (!isRunning && !currentAction) return null;

  return (
    <View
      style={[
        s.card,
        {
          backgroundColor: appTheme.colors.accentPrimarySoft,
          borderColor: appTheme.colors.accentPrimaryBorder,
        },
      ]}
    >
      <ActivityIndicator size="small" color={appTheme.colors.accentPrimary} />
      <Text style={[s.text, { color: appTheme.colors.textPrimary }]} numberOfLines={2}>
        {currentAction || 'El agente esta trabajando en tiempo real...'}
      </Text>
    </View>
  );
};

const s = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
    marginVertical: 8,
  },
  text: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
});
