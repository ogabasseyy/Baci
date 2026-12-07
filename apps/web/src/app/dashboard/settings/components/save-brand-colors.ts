import type { Dispatch, SetStateAction, TransitionStartFunction } from 'react';
import type { useMerchant } from '@/hooks/use-merchant-client';
import type { useToast } from '@/hooks/use-toast';
import type { CachedMerchant } from '@/lib/cached-data';
import { logger } from '@/lib/logger';
import type { BrandColors } from '@/types';

type UpdateMerchantFn = ReturnType<typeof useMerchant>['updateMerchant'];
type ToastFn = (
  props: Parameters<ReturnType<typeof useToast>['toast']>[0]
) => unknown;

interface SaveBrandColorsInput {
  colors: BrandColors;
  merchantId: string;
  updateMerchant: UpdateMerchantFn;
  refreshProfileBaseline: (merchantId: string) => Promise<void>;
  setMerchantState: Dispatch<SetStateAction<CachedMerchant>>;
  setIsDirty: Dispatch<SetStateAction<boolean>>;
  startTransition: TransitionStartFunction;
  toast: ToastFn;
}

export async function saveBrandColors({
  colors,
  merchantId,
  updateMerchant,
  refreshProfileBaseline,
  setMerchantState,
  setIsDirty,
  startTransition,
  toast,
}: SaveBrandColorsInput): Promise<void> {
  startTransition(() => {
    setMerchantState((previous) =>
      previous ? { ...previous, brand_colors: colors } : previous
    );
  });
  setIsDirty(true);
  try {
    await updateMerchant(
      { brand_colors: colors },
      { merchantId, skipReload: true }
    );
    await refreshProfileBaseline(merchantId);
    setIsDirty(false);
  } catch (error) {
    logger.error({ error: error as Error, message: 'Color update failed' });
    toast({
      title: 'Color Update Failed',
      description: 'Could not save color changes.',
      variant: 'destructive',
    });
  }
}
