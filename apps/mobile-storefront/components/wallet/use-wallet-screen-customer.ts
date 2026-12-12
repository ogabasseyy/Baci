import { useShallow } from 'zustand/react/shallow';
import { useRequireAuth } from '@/hooks/use-auth-guard';
import { CONFIG } from '@/lib/config';
import { pickMerchantId } from '@/lib/pick-merchant-id';
import { useAuthStore } from '@/stores/auth-store';

export function useWalletScreenCustomer() {
  const { isLoading: authLoading, redirectTo } = useRequireAuth();
  const { customer, merchantId, updateProfile, user } = useAuthStore(
    useShallow((state) => ({
      customer: state.customer,
      merchantId: state.merchantId,
      updateProfile: state.updateProfile,
      user: state.user,
    }))
  );
  const activeMerchantId =
    pickMerchantId(merchantId, CONFIG.MERCHANT_ID) ?? undefined;
  const activeMerchantSlug = CONFIG.MERCHANT_SLUG?.trim() || undefined;
  return {
    activeMerchantId,
    activeMerchantSlug,
    authLoading,
    customer,
    hasMerchantContext: Boolean(activeMerchantId || activeMerchantSlug),
    redirectTo,
    updateProfile,
    user,
  };
}
