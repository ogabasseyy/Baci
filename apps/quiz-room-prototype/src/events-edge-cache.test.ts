import { describe, expect, it } from 'vitest';
import {
  EVENTS_SNAPSHOT_MAX_AGE_MS,
  isEventsSnapshotFresh,
  MAX_SNAPSHOT_EVENTS,
  parseEventsSnapshotPayload,
  projectEventsSnapshotAtTime,
} from './events-edge-cache';
import { parseEventsListQuery } from './events-edge-query';

describe('events-edge-cache', () => {
  it('bounds the source revision by the trusted publication clock', () => {
    expect(
      parseEventsSnapshotPayload(
        { merchantId: 'm', events: [], sourceUpdatedAtMs: 1000000 },
        500
      ).sourceUpdatedAtMs
    ).toBe(500);
  });
  it('promotes scheduled events to active at startsAt, transitions to finalizing at endsAt, and drops expired events', () => {
    const snapshot = parseEventsSnapshotPayload(
      {
        merchantId: 'merchant-1',
        merchantSlug: 'Ogabassey',
        events: [
          {
            id: 'evt-1',
            status: 'scheduled',
            startsAt: '2026-12-01T09:00:00.000Z',
            endsAt: '2026-12-01T09:15:00.000Z',
            secretInternalField: 'should-be-stripped',
          },
          {
            id: 'evt-old',
            status: 'active',
            startsAt: '2026-12-01T08:00:00.000Z',
            endsAt: '2026-12-01T08:15:00.000Z',
          },
          {
            id: 'evt-completed',
            status: 'completed',
            startsAt: '2026-11-30T08:00:00.000Z',
            endsAt: '2026-11-30T08:15:00.000Z',
          },
        ],
      },
      Date.parse('2026-12-01T08:55:00.000Z')
    );

    expect(snapshot.merchantSlug).toBe('ogabassey');
    expect(
      (snapshot.events[0] as Record<string, unknown>).secretInternalField
    ).toBeUndefined();

    const beforeStart = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T08:59:59.000Z')
    );
    expect(beforeStart.events).toHaveLength(3);
    expect(beforeStart.events[0]?.status).toBe('scheduled');
    expect(beforeStart.events[1]?.status).toBe('finalizing');
    expect(beforeStart.events[2]?.id).toBe('evt-completed');
    expect(beforeStart.events[2]?.status).toBe('completed');

    const atStart = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T09:00:00.000Z')
    );
    expect(atStart.events).toHaveLength(3);
    expect(atStart.events[0]?.status).toBe('active');
    expect(atStart.serverNow).toBe('2026-12-01T09:00:00.000Z');

    const atEnd = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T09:15:00.000Z')
    );
    expect(atEnd.events).toHaveLength(3);
    expect(atEnd.events[0]?.status).toBe('finalizing');

    const afterGrace = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T09:16:01.000Z')
    );
    expect(afterGrace.events).toHaveLength(3);
    expect(afterGrace.events[0]?.status).toBe('finalizing');
    expect(afterGrace.events[1]?.status).toBe('finalizing');
    expect(afterGrace.events[2]?.id).toBe('evt-completed');
  });

  it('enforces max snapshot size, freshness window, query parsing, and pagination', () => {
    const tooMany = Array.from({ length: MAX_SNAPSHOT_EVENTS + 1 }, (_, i) => ({
      id: `evt-${i}`,
      status: 'scheduled',
    }));
    expect(() =>
      parseEventsSnapshotPayload({ merchantId: 'm-1', events: tooMany })
    ).toThrow(/cannot exceed/);

    const nowMs = Date.parse('2026-12-01T09:00:00.000Z');
    const snapshot = parseEventsSnapshotPayload(
      {
        merchantId: 'm-1',
        hasActiveTestEvents: true,
        events: [
          { id: 'evt-1', status: 'active' },
          { id: 'evt-2', status: 'active' },
          { id: 'evt-3', status: 'active' },
        ],
      },
      nowMs
    );
    expect(snapshot.hasActiveTestEvents).toBe(true);
    expect(isEventsSnapshotFresh(snapshot, nowMs + 60_000)).toBe(true);
    expect(
      isEventsSnapshotFresh(snapshot, nowMs + EVENTS_SNAPSHOT_MAX_AGE_MS + 1)
    ).toBe(false);

    const parsed = parseEventsListQuery(
      new URL(
        'https://edge.test/api/quiz/events?merchantSlug=Ogabassey&limit=250&offset=-1'
      )
    );
    expect(parsed).toEqual({
      stubKey: 'events-snapshot:slug:ogabassey',
      limit: 100,
      offset: 0,
    });

    const page1 = projectEventsSnapshotAtTime(snapshot, nowMs, {
      limit: 2,
      offset: 0,
    });
    expect(page1.events.map((e) => e.id)).toEqual(['evt-1', 'evt-2']);
    expect(page1.pagination).toEqual({
      hasMore: true,
      limit: 2,
      nextOffset: 2,
      offset: 0,
    });
  });
});
