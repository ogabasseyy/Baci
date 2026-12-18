import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { SantaSavingsScreen } from '@/components/wallet/savings/SantaSavingsScreen';
import { CONFIG } from '@/lib/config';
import { captureSantaLink } from '@/services/capture-santa-link';

export default function WalletSantaSavingsRoute() {
  const { utm_source, utm_medium, utm_campaign, utm_content, cta } =
    useLocalSearchParams();
  useEffect(() => {
    if (CONFIG.MERCHANT_SLUG === 'ogabassey')
      captureSantaLink({
        utm_source,
        utm_medium,
        utm_campaign,
        utm_content,
        cta,
      });
  }, [utm_source, utm_medium, utm_campaign, utm_content, cta]);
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
