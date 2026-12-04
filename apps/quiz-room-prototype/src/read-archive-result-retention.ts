import {
  archiveRetentionMarkerSchema,
  archiveRetentionPublicationMapSchema,
} from './schemas/archive-result-retention';

export const RESULT_SHARD_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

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
    const snapshot = archiveRetentionPublicationMapSchema.safeParse(
      await response.json()
    );
    if (!snapshot.success) return null;
    const marker = archiveRetentionMarkerSchema.safeParse(
      snapshot.data.publishedEvents[eventId]
    );
    if (!marker.success || marker.data.publishedAtMs > nowMs) return null;
    const expiresAtMs = marker.data.publishedAtMs + RESULT_SHARD_RETENTION_MS;
    return Number.isSafeInteger(expiresAtMs) ? expiresAtMs : null;
  } catch {
    return null;
  }
}
