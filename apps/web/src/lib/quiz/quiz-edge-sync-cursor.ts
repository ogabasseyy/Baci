const MAX_TRACKED_PUBLISHED_EVENTS = 200;
const publishedEventIds = new Set<string>();
const cursorCache = new Map<string, string | null>();
const privacyStateSignatures = new Map<string, string>();

export function resetPublishedEdgeEventsState(): void {
  publishedEventIds.clear();
  cursorCache.clear();
  privacyStateSignatures.clear();
}

export function getCachedPrivacySignature(eventId: string): string | undefined {
  return privacyStateSignatures.get(eventId);
}

export function setCachedPrivacySignature(
  eventId: string,
  signature: string
): void {
  if (privacyStateSignatures.size >= MAX_TRACKED_PUBLISHED_EVENTS) {
    const oldest = privacyStateSignatures.keys().next().value;
    if (oldest) privacyStateSignatures.delete(oldest);
  }
  privacyStateSignatures.set(eventId, signature);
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

export async function loadDurableCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  key: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<{ ok: true; cursor: string | null } | { ok: false }> {
  if (cursorCache.has(params.key)) {
    return { ok: true, cursor: cursorCache.get(params.key) ?? null };
  }
  if (params.timeoutMs <= 0) return { ok: false };
  const durable = await readDurableEdgeSyncCursor(params);
  if (!durable.ok) return { ok: false };
  cursorCache.set(params.key, durable.cursor);
  return durable;
}

export async function saveDurableCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  key: string;
  cursor: string | null;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<void> {
  const previous = cursorCache.get(params.key);
  if (cursorCache.has(params.key) && params.cursor === previous) return;
  cursorCache.set(params.key, params.cursor);
  // Reserve a small dedicated persistence budget even when the processing
  // deadline has elapsed so cold invocations resume past processed items.
  await writeDurableEdgeSyncCursor({
    ...params,
    timeoutMs: Math.max(1_000, Math.min(2_000, params.timeoutMs)),
  });
}

export async function readDurableEdgeSyncCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  key: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<{ ok: true; cursor: string | null } | { ok: false }> {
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
    if (!res.ok) return { ok: false };
    const body = (await res.json().catch(() => null)) as {
      cursor?: unknown;
    } | null;
    if (!body) return { ok: false };
    return {
      ok: true,
      cursor:
        typeof body.cursor === 'string' && body.cursor.length > 0
          ? body.cursor
          : null,
    };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function pushEventPrivacyStateIfChanged(params: {
  workerUrl: string;
  coordinatorSecret: string;
  eventId: string;
  suppressedAttemptIds: readonly string[];
  deletedCustomerIds: readonly string[];
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<boolean> {
  const sortedSuppressed = [...params.suppressedAttemptIds].sort();
  const sortedDeleted = [...params.deletedCustomerIds].sort();
  const signature = `${sortedSuppressed.join(',')}|${sortedDeleted.join(',')}`;
  const cached = getCachedPrivacySignature(params.eventId);
  if (cached === signature) return true;
  // On a cold start with zero suppressions and zero deleted customers, record
  // the empty signature without an unnecessary network write.
  if (
    cached === undefined &&
    sortedSuppressed.length === 0 &&
    sortedDeleted.length === 0
  ) {
    setCachedPrivacySignature(params.eventId, signature);
    return true;
  }
  if (params.timeoutMs <= 0) return false;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, Math.min(2_000, params.timeoutMs))
  );
  try {
    const res = await params.fetchImpl(
      `${params.workerUrl}/api/quiz/admin/privacy-state`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eventId: params.eventId,
          suppressedAttemptIds: sortedSuppressed,
          deletedCustomerIds: sortedDeleted,
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) return false;
    setCachedPrivacySignature(params.eventId, signature);
    return true;
  } catch {
    return false;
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
