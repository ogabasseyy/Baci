import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getOxygenServerClockOffset,
  oxygenServerNow,
  resetOxygenServerClock,
  subscribeOxygenServerClock,
  syncOxygenServerClock,
  syncOxygenServerClockFromHeader,
  syncOxygenServerClockFromResponse,
} from './server-clock';

describe('Oxygen server clock calibration', () => {
  afterEach(() => {
    resetOxygenServerClock();
  });

  it('defaults to zero offset and matches local time until calibrated', () => {
    const localNow = Date.parse('2026-12-13T10:12:20.000Z');
    expect(getOxygenServerClockOffset()).toBe(0);
    expect(oxygenServerNow(localNow)).toBe(localNow);
  });

  it('calibrates a device clock that is ahead of server UTC via HTTP Date header', () => {
    const localNow = Date.parse('2026-12-13T10:12:20.000Z');
    const serverDate = 'Sun, 13 Dec 2026 09:16:23 GMT';
    const response = new Response(null, {
      status: 200,
      headers: { Date: serverDate },
    });

    syncOxygenServerClockFromResponse(response, localNow);

    expect(getOxygenServerClockOffset()).toBe(-3_357_000);
    expect(oxygenServerNow(localNow)).toBe(Date.parse(serverDate));
    expect(oxygenServerNow(localNow + 300_000)).toBe(
      Date.parse(serverDate) + 300_000
    );
  });

  it('calibrates a device clock that is behind server UTC via HTTP Date header', () => {
    const localNow = Date.parse('2026-12-13T08:45:00.000Z');
    const serverDate = 'Sun, 13 Dec 2026 09:16:24 GMT';

    syncOxygenServerClockFromHeader(serverDate, localNow);

    expect(oxygenServerNow(localNow)).toBe(Date.parse(serverDate));
  });

  it('ignores missing, invalid, or non-positive server timestamps', () => {
    const localNow = Date.parse('2026-12-13T09:16:23.000Z');
    syncOxygenServerClock(Number.NaN, localNow);
    syncOxygenServerClock(0, localNow);
    syncOxygenServerClock(-1000, localNow);
    syncOxygenServerClockFromHeader(null, localNow);
    syncOxygenServerClockFromHeader('not-a-date', localNow);
    syncOxygenServerClockFromResponse(null, localNow);
    syncOxygenServerClockFromResponse({}, localNow);

    expect(getOxygenServerClockOffset()).toBe(0);
  });

  it('ignores sub-threshold jitter, notifies on meaningful drift, and snaps back to zero when resynced', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeOxygenServerClock(listener);
    const localNow = Date.parse('2026-12-13T10:12:20.000Z');

    // Sub-threshold jitter (< 2s) keeps offset at 0 without churning subscribers.
    syncOxygenServerClock(localNow - 500, localNow);
    expect(getOxygenServerClockOffset()).toBe(0);
    expect(listener).not.toHaveBeenCalled();

    // Meaningful skew (+56m device clock) calibrates and notifies immediately.
    syncOxygenServerClock(localNow - 3_357_000, localNow);
    expect(getOxygenServerClockOffset()).toBe(-3_357_000);
    expect(listener).toHaveBeenCalledTimes(1);

    // Subsequent response with tiny jitter (< 2s) does not churn subscribers.
    syncOxygenServerClock(localNow - 3_357_500, localNow);
    expect(getOxygenServerClockOffset()).toBe(-3_357_000);
    expect(listener).toHaveBeenCalledTimes(1);

    // Enabling automatic time snaps the offset back to 0 and notifies.
    syncOxygenServerClock(localNow - 300, localNow);
    expect(getOxygenServerClockOffset()).toBe(0);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    syncOxygenServerClock(localNow - 10_000, localNow);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
