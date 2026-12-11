import {
  clearPendingAnalyticsEvents,
  drainPendingAnalyticsEvents,
  enqueuePendingAnalyticsEvent,
} from './pending-analytics-events';

function event(name: string, flush?: boolean) {
  return { name, timestamp: '2026-12-11T10:00:00.000Z', flush };
}

beforeEach(clearPendingAnalyticsEvents);
afterEach(clearPendingAnalyticsEvents);

it('evicts the oldest ordinary event and retains earlier accepted completions', () => {
  const firstCompletion = event('completed-first', true);
  const secondCompletion = event('completed-second', true);
  const ordinary = Array.from({ length: 49 }, (_, index) =>
    event(`ordinary-${index}`)
  );
  expect(enqueuePendingAnalyticsEvent(firstCompletion)).toBe(true);
  for (const item of ordinary) {
    expect(enqueuePendingAnalyticsEvent(item)).toBe(true);
  }

  expect(enqueuePendingAnalyticsEvent(secondCompletion)).toBe(true);
  expect(drainPendingAnalyticsEvents()).toEqual([
    firstCompletion,
    ...ordinary.slice(1),
    secondCompletion,
  ]);
  expect(drainPendingAnalyticsEvents()).toEqual([]);
});

it('rejects incoming events when all 50 slots hold accepted completions', () => {
  const completions = Array.from({ length: 50 }, (_, index) =>
    event(`completed-${index}`, true)
  );
  for (const item of completions) {
    expect(enqueuePendingAnalyticsEvent(item)).toBe(true);
  }

  expect(enqueuePendingAnalyticsEvent(event('new-completion', true))).toBe(
    false
  );
  expect(enqueuePendingAnalyticsEvent(event('ordinary'))).toBe(false);
  expect(drainPendingAnalyticsEvents()).toEqual(completions);
});

it('clears buffered events and accepts fresh events afterwards', () => {
  enqueuePendingAnalyticsEvent(event('stale-completion', true));
  clearPendingAnalyticsEvents();
  expect(drainPendingAnalyticsEvents()).toEqual([]);

  const next = event('new-completion', true);
  expect(enqueuePendingAnalyticsEvent(next)).toBe(true);
  expect(drainPendingAnalyticsEvents()).toEqual([next]);
});
