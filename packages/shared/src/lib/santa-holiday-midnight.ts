const lagosClock = new Intl.DateTimeFormat('en', {
  timeZone: 'Africa/Lagos',
  hourCycle: 'h23',
  numberingSystem: 'latn',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

const dayMs = 24 * 60 * 60 * 1000;

export function getMsUntilNextSantaHolidayMidnight(now: Date): number {
  const parts = lagosClock.formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value);
  const second = Number(parts.find((part) => part.type === 'second')?.value);
  const elapsedMs =
    ((hour * 60 + minute) * 60 + second) * 1000 + now.getUTCMilliseconds();

  // Lagos has 24-hour days throughout the supported campaign dates.
  return dayMs - elapsedMs;
}
