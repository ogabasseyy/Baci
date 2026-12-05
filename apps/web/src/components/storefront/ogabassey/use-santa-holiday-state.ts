'use client';

import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { useEffect, useState } from 'react';

type HolidayState = ReturnType<typeof getSantaHolidayState>;
const OFF: HolidayState = { phase: 'off', showSavingsBanner: false };
const MINUTE = 60_000;

export function useSantaHolidayState(
  enabled = true,
  initialState: HolidayState = OFF
) {
  const [state, setState] = useState(initialState);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const next = getSantaHolidayState();
      setState((current) =>
        current.phase === next.phase &&
        current.showSavingsBanner === next.showSavingsBanner
          ? current
          : next
      );
      // Lagos midnight is aligned to a UTC minute. Focus also catches browsers
      // that paused timers while the tab was in the background.
      timer = setTimeout(update, MINUTE - (Date.now() % MINUTE));
    };

    update();
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [enabled]);

  return enabled ? state : OFF;
}
