import { Pressable, Text, View } from 'react-native';
import type Colors from '@/constants/Colors';
import { startSavingsStyles as styles } from './savings/start-savings.styles';

export function SavingsWalletSetupPrompt({
  colors,
  onSetup,
}: {
  colors: (typeof Colors)['light'];
  onSetup: () => void;
}) {
  return (
    <View style={{ gap: 12 }}>
      <Text
        style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 22 }}
      >
        Verify your wallet with PiggyVest to add money to this plan. You’ll
        return here after setup.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onSetup}
        style={styles.primaryButton}
      >
        <Text style={styles.primaryButtonText}>Set up my savings wallet</Text>
      </Pressable>
    </View>
  );
}
