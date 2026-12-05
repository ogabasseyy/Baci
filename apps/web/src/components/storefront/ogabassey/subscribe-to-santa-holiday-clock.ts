const MINUTE_MS = 60_000;

export function subscribeToSantaHolidayClock(refresh: (now: Date) => void) {
  let timer: ReturnType<typeof setTimeout>;
  const update = () => {
    clearTimeout(timer);
    const now = new Date();
    refresh(now);
    // Lagos midnight is aligned to a UTC minute. Use the same timestamp to
    // read the phase and schedule the next tick across the boundary.
    timer = setTimeout(update, MINUTE_MS - (now.getTime() % MINUTE_MS));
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
