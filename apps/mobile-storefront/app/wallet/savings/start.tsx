import { Stack, useLocalSearchParams } from 'expo-router';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { SantaSavingsPlanSetup } from '@/components/wallet/savings/SantaSavingsPlanSetup';
import { StartSavingsScreen } from '@/components/wallet/savings/StartSavingsScreen';

export default function WalletStartSavingsRoute() {
  const { santaTarget } = useLocalSearchParams<{
    santaTarget?: string | string[];
  }>();
  const hasSantaTarget = Array.isArray(santaTarget)
    ? santaTarget.some((value) => value.trim().length > 0)
    : Boolean(santaTarget?.trim());
  const target = Array.isArray(santaTarget)
    ? santaTarget.every((value) => value === santaTarget[0])
      ? santaTarget[0]
      : undefined
    : santaTarget;
  return (
    <>
      <Stack.Screen options={{ title: 'Start Savings' }} />
      <StorefrontScreenShell edges={['bottom']} themeBackground>
        {hasSantaTarget ? (
          <SantaSavingsPlanSetup target={target ?? ''} />
        ) : (
          <StartSavingsScreen />
        )}
      </StorefrontScreenShell>
    </>
  );
}
