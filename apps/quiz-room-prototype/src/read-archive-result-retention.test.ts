import { expect, it, vi } from 'vitest';
import {
  RESULT_SHARD_RETENTION_MS,
  readArchiveResultRetention,
} from './read-archive-result-retention';

const nowMs = 1_800_000_000_000;
const eventId = 'event/with scope';
const publishedAtMs = nowMs - 5 * 60_000;
const archiveMarker = {
  eventStatus: 'completed',
  publicationVersion: 'a'.repeat(64),
  publishedAtMs,
};

function coordinator(response: Response) {
  const fetch = vi.fn().mockResolvedValue(response);
  return { fetch, getCoordinator: vi.fn(() => ({ fetch })) };
}

it('uses persisted close and checks the caller’s exact event coordinator', async () => {
  const { getCoordinator, fetch } = coordinator(
    Response.json({ publishedEvents: { [eventId]: archiveMarker } })
  );

  await expect(
    readArchiveResultRetention(eventId, getCoordinator, nowMs)
  ).resolves.toBe(publishedAtMs + RESULT_SHARD_RETENTION_MS);
  expect(getCoordinator).toHaveBeenCalledExactlyOnceWith(eventId);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://coord.internal/internal/control-state?eventId=event%2Fwith+scope'
  );
});

it.each([
  undefined,
  { publishedAtMs, eventStatus: 'completed' },
  { ...archiveMarker, publicationVersion: 'legacy' },
  { ...archiveMarker, publishedAtMs: nowMs + 1 },
  { ...archiveMarker, publishedAtMs: 0 },
  { ...archiveMarker, publishedAtMs: '1800000000000' },
  { ...archiveMarker, eventStatus: 'active' },
])('fails closed for an unknown or malformed archive marker %#', async (marker) => {
  const { getCoordinator } = coordinator(
    Response.json({
      publishedEvents: { [eventId]: marker, other: archiveMarker },
    })
  );
  await expect(
    readArchiveResultRetention(eventId, getCoordinator, nowMs)
  ).resolves.toBeNull();
});

it('rejects coordinator responses that cannot prove a committed archive', async () => {
  for (const response of [
    new Response('not JSON'),
    Response.json(
      { publishedEvents: { [eventId]: archiveMarker } },
      { status: 503 }
    ),
  ]) {
    const { getCoordinator } = coordinator(response);
    await expect(
      readArchiveResultRetention(eventId, getCoordinator, nowMs)
    ).resolves.toBeNull();
  }
  await expect(
    readArchiveResultRetention(
      eventId,
      () => ({ fetch: vi.fn().mockRejectedValue(new Error('unavailable')) }),
      nowMs
    )
  ).resolves.toBeNull();
});
