import { getMsUntilNextSantaHolidayMidnight } from '@baci/shared/lib/santa-holiday';

export function subscribeToSantaHolidayClock(refresh: (now: Date) => void) {
  let timer: ReturnType<typeof setTimeout>;
  const update = () => {
    clearTimeout(timer);
    const now = new Date();
    // Apply this boundary before scheduling the following Lagos midnight.
    refresh(now);
    timer = setTimeout(update, getMsUntilNextSantaHolidayMidnight(now));
  };

  update();
  window.addEventListener('focus', update);
  document.addEventListener('visibilitychange', update);
  return () => {
    clearTimeout(timer);
    window.removeEventListener('focus', update);
    document.removeEventListener('visibilitychange', update);
  };
}
