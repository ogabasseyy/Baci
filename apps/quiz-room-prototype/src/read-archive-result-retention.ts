import { z } from 'zod';

export const RESULT_SHARD_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const publicationMapSchema = z.object({
  publishedEvents: z.record(z.string(), z.unknown()),
});

const archiveMarkerSchema = z.object({
  eventStatus: z.enum(['completed', 'cancelled']),
  publicationVersion: z.string().regex(/^[0-9a-f]{64}$/),
  publishedAtMs: z
    .number()
    .int()
    .positive()
    .max(Number.MAX_SAFE_INTEGER - RESULT_SHARD_RETENTION_MS),
});

export async function readArchiveResultRetention(
  eventId: string,
  getCoordinator: (eventId: string) => {
    fetch: (url: string) => Promise<Response>;
  },
  nowMs = Date.now()
): Promise<number | null> {
  const url = new URL('https://coord.internal/internal/control-state');
  url.searchParams.set('eventId', eventId);

  try {
    const response = await getCoordinator(eventId).fetch(url.href);
    if (response.status !== 200) return null;
    const snapshot = publicationMapSchema.safeParse(await response.json());
    if (!snapshot.success) return null;
    const marker = archiveMarkerSchema.safeParse(
      snapshot.data.publishedEvents[eventId]
    );
    if (!marker.success || marker.data.publishedAtMs > nowMs) return null;
    return marker.data.publishedAtMs + RESULT_SHARD_RETENTION_MS;
  } catch {
    return null;
  }
}
