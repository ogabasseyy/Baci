// Client hook subscribes to runtime capabilities and starts requests after paint.
'use client';

import {
  createRuntimeImeiAvailability,
  type ImeiDeviceCategory,
  parseRuntimeImeiTierKeys,
} from '@baci/shared/imei';
import { useEffect, useState, useSyncExternalStore } from 'react';

export function useImeiRuntimeAvailability(device: ImeiDeviceCategory) {
  const [usdtWalletEnabled, setUsdtWalletEnabled] = useState(false);
  const [availability] = useState(() =>
    createRuntimeImeiAvailability({
      fetchTierKeys: async ({ device: requestedDevice, signal }) => {
        const query = new URLSearchParams({
          device: requestedDevice,
          clientCapabilities: 'imei-async-v1',
        });
        const response = await fetch(`/api/storefront/imei-check?${query}`, {
          method: 'GET',
          cache: 'no-store',
          signal,
        });
        if (!response.ok) throw new Error('IMEI capability request failed');
        const payload = (await response.json()) as {
          usdtWalletEnabled?: unknown;
        };
        if (typeof payload.usdtWalletEnabled === 'boolean') {
          setUsdtWalletEnabled(payload.usdtWalletEnabled);
        }
        return parseRuntimeImeiTierKeys(payload);
      },
    })
  );
  const snapshot = useSyncExternalStore(
    availability.subscribe,
    availability.getSnapshot,
    availability.getSnapshot
  );
  useEffect(() => availability.load(device), [availability, device]);
  return {
    ...availability.getView(device, snapshot),
    usdtWalletEnabled,
  };
}
