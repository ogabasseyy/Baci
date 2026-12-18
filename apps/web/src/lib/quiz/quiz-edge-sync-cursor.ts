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
  if (params.timeoutMs <= 0) return { ok: false };
  // Always refresh from durable DO storage at sweep start so overlapping
  // workers (VPS cron vs Vercel fallback) never rewind another worker's cursor.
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
}): Promise<boolean> {
  const hasPrevious = cursorCache.has(params.key);
  const previous = cursorCache.get(params.key) ?? null;
  if (hasPrevious && params.cursor === previous) return true;
  // Compare-and-set against the cursor value loaded by this sweep so an
  // overlapping slower worker cannot rewind newer durable progress.
  const persisted = await writeDurableEdgeSyncCursor({
    ...params,
    expectedCursor: hasPrevious ? previous : undefined,
    timeoutMs: Math.max(1_000, Math.min(2_000, params.timeoutMs)),
  });
  if (persisted) {
    cursorCache.set(params.key, params.cursor);
  }
  return persisted;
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

const PRIVACY_BATCH_CHUNK_SIZE = 1_000;

export async function pushEventPrivacyStateIfChanged(params: {
  workerUrl: string;
  coordinatorSecret: string;
  eventId: string;
  suppressedAttemptIds: readonly string[];
  deletedCustomerIds: readonly string[];
  mode?: 'append' | 'replace';
  retentionExpiresAtMs?: number;
  publishedStatus?: 'completed' | 'cancelled';
  publishedAtMs?: number;
  cacheKeySuffix?: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<boolean> {
  const sortedSuppressed = [...params.suppressedAttemptIds].sort();
  const sortedDeleted = [...params.deletedCustomerIds].sort();
  const mode = params.mode ?? 'append';
  const cacheKey = params.cacheKeySuffix
    ? `${params.eventId}:${params.cacheKeySuffix}`
    : params.eventId;
  const signature = `${mode}|${params.publishedStatus ?? ''}|${params.publishedAtMs ?? ''}|${sortedSuppressed.join(',')}|${sortedDeleted.join(',')}`;
  const cached = getCachedPrivacySignature(cacheKey);
  if (cached === signature) return true;
  if (
    cached === undefined &&
    !params.publishedStatus &&
    sortedSuppressed.length === 0 &&
    sortedDeleted.length === 0
  ) {
    setCachedPrivacySignature(cacheKey, signature);
    return true;
  }
  if (params.timeoutMs <= 0) return false;

  const totalChunks = Math.max(
    1,
    Math.ceil(sortedSuppressed.length / PRIVACY_BATCH_CHUNK_SIZE),
    Math.ceil(sortedDeleted.length / PRIVACY_BATCH_CHUNK_SIZE)
  );
  const deadlineMs = Date.now() + Math.max(1, params.timeoutMs);
  for (let i = 0; i < totalChunks; i += 1) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) return false;
    const start = i * PRIVACY_BATCH_CHUNK_SIZE;
    const suppressedChunk = sortedSuppressed.slice(
      start,
      start + PRIVACY_BATCH_CHUNK_SIZE
    );
    const deletedChunk = sortedDeleted.slice(
      start,
      start + PRIVACY_BATCH_CHUNK_SIZE
    );
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.max(1, Math.min(2_000, remainingMs))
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
            suppressedAttemptIds: suppressedChunk,
            deletedCustomerIds: deletedChunk,
            mode: i === 0 ? mode : 'append',
            ...(params.retentionExpiresAtMs !== undefined
              ? { retentionExpiresAtMs: params.retentionExpiresAtMs }
              : {}),
            ...(i === 0 && params.publishedStatus
              ? {
                  publishedStatus: params.publishedStatus,
                  ...(params.publishedAtMs !== undefined
                    ? { publishedAtMs: params.publishedAtMs }
                    : {}),
                }
              : {}),
          }),
          signal: controller.signal,
        }
      );
      if (!res.ok) return false;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  setCachedPrivacySignature(cacheKey, signature);
  return true;
}

export async function writeDurableEdgeSyncCursor(params: {
  workerUrl: string;
  coordinatorSecret: string;
  key: string;
  cursor: string | null;
  expectedCursor?: string | null;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, Math.min(2_000, params.timeoutMs))
  );
  try {
    const res = await params.fetchImpl(
      `${params.workerUrl}/api/quiz/admin/sync-cursor?key=${encodeURIComponent(params.key)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          cursor: params.cursor,
          ...(params.expectedCursor !== undefined
            ? { expectedCursor: params.expectedCursor }
            : {}),
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as {
      applied?: unknown;
    } | null;
    return body?.applied !== false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
