import { describe, expect, it } from 'vitest';
import { merchantQuizEdgeScheduleSchema } from './quiz-merchant-edge-schedule';

describe('merchant quiz edge schedule envelope', () => {
  it('requires a test activity marker while accepting an empty public schedule', () => {
    const empty = {
      merchantSlug: null,
      hasActiveTestEvents: false,
      events: [],
    };
    expect(merchantQuizEdgeScheduleSchema.safeParse(empty).success).toBe(true);
    expect(
      merchantQuizEdgeScheduleSchema.safeParse({
        merchantSlug: empty.merchantSlug,
        events: empty.events,
      }).success
    ).toBe(false);
  });

  it('bounds the payload before evaluating individual events', () => {
    const snapshot = {
      merchantSlug: 'store',
      hasActiveTestEvents: true,
      events: Array.from({ length: 200 }, () => ({})),
    };
    expect(merchantQuizEdgeScheduleSchema.safeParse(snapshot).success).toBe(
      true
    );
    expect(
      merchantQuizEdgeScheduleSchema.safeParse({
        ...snapshot,
        events: [...snapshot.events, {}],
      }).success
    ).toBe(false);
  });
});
