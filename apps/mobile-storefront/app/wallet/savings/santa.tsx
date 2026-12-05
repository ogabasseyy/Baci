import { Redirect, Stack } from 'expo-router';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { SantaSavingsScreen } from '@/components/wallet/savings/SantaSavingsScreen';
import { CONFIG } from '@/lib/config';

export default function WalletSantaSavingsRoute() {
  if (CONFIG.MERCHANT_SLUG !== 'ogabassey') return <Redirect href="/" />;

  return (
    <>
      <Stack.Screen options={{ title: 'Santa Savings Challenge' }} />
      <StorefrontScreenShell edges={['bottom']} themeBackground>
        <SantaSavingsScreen />
      </StorefrontScreenShell>
    </>
  );
}
