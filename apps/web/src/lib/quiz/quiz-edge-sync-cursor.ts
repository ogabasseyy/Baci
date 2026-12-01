const MAX_TRACKED_PUBLISHED_EVENTS = 200;
const publishedEventIds = new Set<string>();
let eventScanCursorId: string | null = null;

export function resetPublishedEdgeEventsState(): void {
  publishedEventIds.clear();
  eventScanCursorId = null;
}

export function isTrackedPublishedEvent(eventId: string): boolean {
  return publishedEventIds.has(eventId);
}

export function trackPublishedEvent(eventId: string): void {
  if (publishedEventIds.size >= MAX_TRACKED_PUBLISHED_EVENTS) {
    const oldest = publishedEventIds.values().next().value;
    if (oldest) publishedEventIds.delete(oldest);
  }
  publishedEventIds.add(eventId);
}

export async function loadAutoPublishCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<string | null> {
  if (eventScanCursorId !== null) return eventScanCursorId;
  if (params.timeoutMs <= 0) return null;
  return await readDurableEdgeSyncCursor({ ...params, key: 'auto_publish' });
}

export async function saveAutoPublishCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  cursor: string | null;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<void> {
  if (params.cursor === eventScanCursorId) return;
  eventScanCursorId = params.cursor;
  if (params.timeoutMs <= 0) return;
  await writeDurableEdgeSyncCursor({ ...params, key: 'auto_publish' });
}

export async function readDurableEdgeSyncCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  key: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, Math.min(2_000, params.timeoutMs))
  );
  try {
    const res = await params.fetchImpl(
      `${params.workerUrl}/api/quiz/admin/sync-cursor?key=${encodeURIComponent(params.key)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as {
      cursor?: unknown;
    } | null;
    return typeof body?.cursor === 'string' && body.cursor.length > 0
      ? body.cursor
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function writeDurableEdgeSyncCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  key: string;
  cursor: string | null;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, Math.min(2_000, params.timeoutMs))
  );
  try {
    await params.fetchImpl(
      `${params.workerUrl}/api/quiz/admin/sync-cursor?key=${encodeURIComponent(params.key)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cursor: params.cursor }),
        signal: controller.signal,
      }
    );
  } catch {
    // Best-effort durable cursor save; process-local fallback still holds value.
  } finally {
    clearTimeout(timer);
  }
}
