import { Stack, useLocalSearchParams } from 'expo-router';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { SantaSavingsPlanSetup } from '@/components/wallet/savings/SantaSavingsPlanSetup';
import { StartSavingsScreen } from '@/components/wallet/savings/StartSavingsScreen';

export default function WalletStartSavingsRoute() {
  const { santaTarget } = useLocalSearchParams<{
    santaTarget?: string | string[];
  }>();
  const requestedTargets = Array.isArray(santaTarget)
    ? santaTarget
    : [santaTarget ?? ''];
  const [target, conflictingTarget] = new Set(
    requestedTargets.map((value) => value.trim()).filter(Boolean)
  );
  return (
    <>
      <Stack.Screen options={{ title: 'Start Savings' }} />
      <StorefrontScreenShell edges={['bottom']} themeBackground>
        {target ? (
          <SantaSavingsPlanSetup target={conflictingTarget ? null : target} />
        ) : (
          <StartSavingsScreen />
        )}
      </StorefrontScreenShell>
    </>
  );
}
