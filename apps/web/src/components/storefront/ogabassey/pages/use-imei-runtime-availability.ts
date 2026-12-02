// Client hook subscribes to runtime capabilities and starts requests after paint.
'use client';

import {
  createRuntimeImeiAvailability,
  fetchRuntimeImeiTierKeys,
  type ImeiDeviceCategory,
} from '@baci/shared/imei';
import { useEffect, useState, useSyncExternalStore } from 'react';

export function useImeiRuntimeAvailability(device: ImeiDeviceCategory) {
  const [usdtWalletEnabled, setUsdtWalletEnabled] = useState(false);
  const [availability] = useState(() =>
    createRuntimeImeiAvailability({
      fetchTierKeys: async ({ device: requestedDevice, signal }) => {
        try {
          return await fetchRuntimeImeiTierKeys({
            device: requestedDevice,
            onCapabilities: (capabilities) => {
              if (!signal?.aborted) {
                setUsdtWalletEnabled(capabilities.usdtWalletEnabled);
              }
            },
            signal,
          });
        } catch (error) {
          if (!signal?.aborted) {
            setUsdtWalletEnabled(false);
          }
          throw error;
        }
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
