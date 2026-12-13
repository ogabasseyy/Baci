import {
  getMsUntilNextSantaHolidayMidnight,
  getSantaHolidayState,
  hasSantaSavingsChallengeEnded,
} from '@baci/shared/lib/santa-holiday';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { CONFIG } from '@/lib/config';

const inactiveHoliday = {
  phase: 'off',
  seasonYear: null,
  showSavingsBanner: false,
  savingsChallengeEnded: false,
} as const;

function readSantaHoliday(now = new Date()) {
  return {
    ...getSantaHolidayState(now),
    // The active December window in Lagos falls entirely within one UTC year.
    seasonYear: now.getUTCFullYear(),
    savingsChallengeEnded: hasSantaSavingsChallengeEnded(now),
  };
}

export function useSantaHoliday() {
  const isOgabassey = CONFIG.MERCHANT_SLUG === 'ogabassey';
  const [holiday, setHoliday] = useState(() =>
    isOgabassey ? readSantaHoliday() : inactiveHoliday
  );

  useEffect(() => {
    if (!isOgabassey) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      const now = new Date();
      // Apply this boundary before scheduling the following Lagos midnight.
      const current = readSantaHoliday(now);
      setHoliday((previous) =>
        previous.phase === current.phase &&
        previous.seasonYear === current.seasonYear &&
        previous.showSavingsBanner === current.showSavingsBanner &&
        previous.savingsChallengeEnded === current.savingsChallengeEnded
          ? previous
          : current
      );
      timer = setTimeout(refresh, getMsUntilNextSantaHolidayMidnight(now));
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
