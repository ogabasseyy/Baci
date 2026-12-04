import { Stack, useLocalSearchParams } from 'expo-router';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { SantaSavingsPlanSetup } from '@/components/wallet/savings/SantaSavingsPlanSetup';
import { StartSavingsScreen } from '@/components/wallet/savings/StartSavingsScreen';

export default function WalletStartSavingsRoute() {
  const { santaTarget } = useLocalSearchParams<{ santaTarget?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: 'Start Savings' }} />
      <StorefrontScreenShell edges={['bottom']} themeBackground>
        {typeof santaTarget === 'string' ? (
          <SantaSavingsPlanSetup target={santaTarget} />
        ) : (
          <StartSavingsScreen />
        )}
      </StorefrontScreenShell>
    </>
  );
}
