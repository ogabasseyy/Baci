import type { PayOnDeliverySelectorItem } from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { searchMobilePodTargets } from './pod-admin-api';

export function usePodBrandTargets(merchantId: string) {
  const [brands, setBrands] = useState<PayOnDeliverySelectorItem[]>([]);
  const [loadingBrands, setLoadingBrands] = useState(false);
  const [brandLoadError, setBrandLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [brandSearch, setBrandSearch] = useState('');

  useEffect(() => {
    void reloadTick;
    if (!merchantId) return;
    let cancelled = false;
    const trimmed = brandSearch.trim();
    const run = () => {
      setLoadingBrands(true);
      setBrandLoadError(false);
      void searchMobilePodTargets({
        merchantId,
        targetType: 'brand',
        search: trimmed,
      })
        .then((items) => !cancelled && setBrands(items))
        .catch(() => {
          if (cancelled) return;
          setBrands([]);
          setBrandLoadError(true);
        })
        .finally(() => !cancelled && setLoadingBrands(false));
    };
    const timer = trimmed ? setTimeout(run, 250) : null;
    if (!trimmed) run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [merchantId, brandSearch, reloadTick]);

  return {
    brands,
    loadingBrands,
    brandLoadError,
    brandSearch,
    setBrandSearch,
    retryBrands: () => setReloadTick((prev) => prev + 1),
  };
}
