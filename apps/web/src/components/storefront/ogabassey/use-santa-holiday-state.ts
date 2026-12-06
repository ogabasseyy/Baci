'use client';

import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { useEffect, useState } from 'react';
import { subscribeToSantaHolidayClock } from './subscribe-to-santa-holiday-clock';

type HolidayState = ReturnType<typeof getSantaHolidayState>;
const OFF: HolidayState = { phase: 'off', showSavingsBanner: false };

export function useSantaHolidayState(
  enabled = true,
  initialState: HolidayState = OFF
) {
  const [state, setState] = useState(initialState);

  useEffect(() => {
    if (!enabled) return;
    return subscribeToSantaHolidayClock((now) => {
      const next = getSantaHolidayState(now);
      setState((current) =>
        current.phase === next.phase &&
        current.showSavingsBanner === next.showSavingsBanner
          ? current
          : next
      );
    });
  }, [enabled]);

  return enabled ? state : OFF;
}
