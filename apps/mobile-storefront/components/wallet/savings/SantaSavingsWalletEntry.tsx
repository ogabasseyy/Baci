import { useIsFocused, useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useAppActive } from '@/components/storefront/use-app-active';
import { useSantaSavings } from '@/lib/santa-savings';
import {
  formatSantaCampaignRange,
  formatSantaScheduleTime,
} from '@/lib/santa-savings-dates';
import { santaStyles as styles } from './santa-savings.styles';

export function SantaSavingsWalletEntry() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const isAppActive = useAppActive();
  const { campaign } = useSantaSavings('wallet', isFocused && isAppActive);
  const status = campaign.data;
  if (
    status?.phase === 'disabled' ||
    (status?.phase === 'closed' && !status.plan)
  ) {
    return null;
  }
  if (campaign.isError) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry Santa Savings Challenge"
        accessibilityState={{ disabled: campaign.isFetching }}
        disabled={campaign.isFetching}
        onPress={() => void campaign.refetch()}
        style={styles.walletCard}
      >
        <Text style={styles.bannerTitle}>Could not load the challenge.</Text>
        <Text style={styles.bannerSubtitle}>
          {campaign.isFetching ? 'Loading…' : 'Try again'}
        </Text>
      </Pressable>
    );
  }
  if (!status) return null;
  const openingTime =
    status.phase === 'upcoming'
      ? formatSantaScheduleTime(status.opensAt)
      : null;
  const closingTime =
    status.phase === 'closed' ? null : formatSantaScheduleTime(status.closesAt);
  const subtitle = openingTime
    ? `Opens ${openingTime}`
    : closingTime
      ? `Closes ${closingTime}`
      : status.plan
        ? 'View your challenge'
        : formatSantaCampaignRange(status.opensOn, status.deadline);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Santa Savings Challenge"
      onPress={() => router.push('/wallet/savings/santa')}
      style={styles.walletCard}
    >
      <Text style={styles.bannerTitle}>Santa Savings Challenge</Text>
      {subtitle ? <Text style={styles.bannerSubtitle}>{subtitle}</Text> : null}
    </Pressable>
  );
}
