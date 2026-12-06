import type {
  PayOnDeliveryManagementState,
  PayOnDeliverySelectorItem,
} from '@baci/shared/contracts';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { resolveFeatureSettingsAccess } from '@/app/api/merchant/features/resolve-feature-settings-access';
import { logger } from '@/lib/logger';
import { getMerchantForUser } from '@/lib/merchant-server';
import { loadMerchantPayOnDeliveryState } from '@/lib/pay-on-delivery/load-merchant-pod-state';
import { createClient } from '@/lib/supabase/server';
import { PayOnDeliverySettingsClient } from './pay-on-delivery-client';

export const metadata: Metadata = {
  title: 'Pay on Delivery | Baci',
  description:
    'Choose which products, brands, and delivery areas qualify for Pay on Delivery.',
};

async function loadInitialBrands(
  supabase: ReturnType<typeof createClient>,
  merchantId: string
): Promise<PayOnDeliverySelectorItem[] | undefined> {
  const { data, error } = await supabase
    .from('brands')
    .select('id, name, is_active')
    .eq('merchant_id', merchantId)
    .eq('is_active', true)
    .order('name', { ascending: true })
    .limit(25);
  if (error) {
    logger.warn({
      message: 'Failed to preload Pay on Delivery brand chips on server',
      merchantId,
      error,
    });
    return undefined;
  }
  return (data ?? []).map((row) => ({
    id: row.id.toLowerCase(),
    label: row.name,
    subtitle: 'Entire brand',
    isActive: row.is_active === true,
  }));
}

export default async function PayOnDeliverySettingsPage() {
  const { merchant, merchantLookupStatus, user } = await getMerchantForUser();
  if (merchantLookupStatus === 'unauthenticated') {
    redirect(
      '/login?redirect=%2Fdashboard%2Fsettings%2Fpayments%2Fpay-on-delivery'
    );
  }
  if (!user || !merchant) {
    return null;
  }

  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  const { access, error: accessError } = await resolveFeatureSettingsAccess({
    permission: 'read',
    requestedMerchantId: merchant.id,
    supabase,
    userId: user.id,
  });

  if (accessError || !access) {
    return (
      <PayOnDeliverySettingsClient
        merchantId={merchant.id}
        initialState={null}
        initialError={
          accessError?.message ??
          'You do not have access to Pay on Delivery settings.'
        }
      />
    );
  }

  let initialState: PayOnDeliveryManagementState | null = null;
  let initialBrands: PayOnDeliverySelectorItem[] | undefined;
  let initialError: string | null = null;

  try {
    const [loadedState, loadedBrands] = await Promise.all([
      loadMerchantPayOnDeliveryState(supabase, access.merchantId),
      loadInitialBrands(supabase, access.merchantId),
    ]);
    initialState = loadedState;
    initialBrands = loadedBrands;
  } catch (error) {
    logger.error({
      message: 'Failed to preload Pay on Delivery settings on server',
      merchantId: access.merchantId,
      error: error instanceof Error ? error : new Error('Unknown error'),
    });
    initialError = 'Unable to load Pay on Delivery settings.';
  }

  return (
    <PayOnDeliverySettingsClient
      merchantId={access.merchantId}
      initialState={initialState}
      initialBrands={initialBrands}
      initialError={initialError}
    />
  );
}
