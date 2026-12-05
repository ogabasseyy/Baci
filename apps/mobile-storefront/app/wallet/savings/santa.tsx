import { Stack } from 'expo-router';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { SantaSavingsScreen } from '@/components/wallet/savings/SantaSavingsScreen';

export default function WalletSantaSavingsRoute() {
  return (
    <>
      <Stack.Screen options={{ title: 'Santa Savings Challenge' }} />
      <StorefrontScreenShell edges={['bottom']} themeBackground>
        <SantaSavingsScreen />
      </StorefrontScreenShell>
    </>
  );
}
