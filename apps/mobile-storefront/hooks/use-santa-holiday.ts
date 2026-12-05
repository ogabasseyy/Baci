import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { CONFIG } from '@/lib/config';

const inactiveHoliday = { phase: 'off', showSavingsBanner: false } as const;
const minute = 60_000;

export function useSantaHoliday() {
  const isOgabassey = CONFIG.MERCHANT_SLUG === 'ogabassey';
  const [holiday, setHoliday] = useState(() =>
    isOgabassey ? getSantaHolidayState() : inactiveHoliday
  );

  useEffect(() => {
    if (!isOgabassey) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      const now = new Date();
      const current = getSantaHolidayState(now);
      setHoliday((previous) =>
        previous.phase === current.phase &&
        previous.showSavingsBanner === current.showSavingsBanner
          ? previous
          : current
      );
      timer = setTimeout(refresh, minute - (now.getTime() % minute));
    };
    const subscription = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state === 'active') refresh();
    });
    if (
      AppState.currentState !== 'background' &&
      AppState.currentState !== 'inactive'
    ) {
      refresh();
    }
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [isOgabassey]);

  return isOgabassey ? holiday : inactiveHoliday;
}
