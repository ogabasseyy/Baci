import { useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { SANTA_DATES, useSantaSavings } from '@/lib/santa-savings';
import { santaStyles as styles } from './santa-savings.styles';

export function SantaSavingsWalletEntry() {
  const router = useRouter();
  const { campaign } = useSantaSavings();
  const status = campaign.data;
  if (
    !status ||
    status.phase === 'disabled' ||
    (status.phase === 'closed' && !status.plan)
  ) {
    return null;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Santa Savings Challenge"
      onPress={() => router.push('/wallet/savings/santa')}
      style={styles.walletCard}
    >
      <Text style={styles.bannerTitle}>Santa Savings Challenge</Text>
      <Text style={styles.bannerSubtitle}>
        {status.plan ? 'View your challenge' : SANTA_DATES}
      </Text>
    </Pressable>
  );
}
