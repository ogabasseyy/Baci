import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';
import type { EventCoordinatorEngine } from './coordinator';
import {
  admitEdgePlayerInCoordinator,
  claimAtomicKeyInShard,
  type EdgeAdmissionRequest,
  type EdgeShardClaimRequest,
  purgeAtomicKeyInShard,
} from './edge-admission-store';
import {
  isEventsSnapshotFresh,
  parseEventsSnapshotPayload,
  projectEventsSnapshotAtTime,
  type QuizEventsSnapshot,
} from './events-edge-cache';

export interface CoordinatorEdgeStorageLike {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean | undefined>;
  transaction?: <T>(
    closure: (
      txn: Pick<CoordinatorEdgeStorageLike, 'get' | 'put' | 'delete'>
    ) => Promise<T>
  ) => Promise<T>;
  getAlarm(): Promise<number | null>;
  setAlarm(scheduledTime: number): Promise<void>;
}

export interface CoordinatorEdgeInternalDeps {
  storage: CoordinatorEdgeStorageLike;
  engine: EventCoordinatorEngine;
  ensureAlarmForEvent(eventId: string): Promise<void>;
  onPrivacyStateUpdated?: (
    eventId: string,
    snapshot: QuizControlStateSnapshot
  ) => Promise<void>;
  readJsonBody<T>(request: Request): Promise<T>;
  jsonResponse(
    data: unknown,
    status?: number,
    headers?: Record<string, string>
  ): Response;
}

const DEFAULT_PRIVACY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export async function propagatePrivacyUpdateToResultShards(params: {
  eventId: string;
  snapshot: QuizControlStateSnapshot;
  shardCount: number;
  getShardStub: (name: string) => { fetch: typeof fetch };
}): Promise<void> {
  const body = JSON.stringify({ ...params.snapshot, eventId: params.eventId });
  const shardNames = Array.from({ length: params.shardCount }, (_, idx) => [
    `${params.eventId}:shard:${idx}`,
    `attempt-shard:${idx}`,
  ]).flat();
  const responses = await Promise.all(
    shardNames.map((name) =>
      params
        .getShardStub(name)
        .fetch('https://shard.internal/internal/control-state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
    )
  );
  const failed = responses.find((res) => !res.ok);
  if (failed) {
    throw new QuizRoomError(
      'QUIZ_SHARD_INVALIDATION_FAILED',
      `Failed to propagate privacy update to result shards (${failed.status})`,
      503
    );
  }
}

export async function handleCoordinatorEdgeInternalRoute(
  request: Request,
  url: URL,
  deps: CoordinatorEdgeInternalDeps
): Promise<Response | null> {
  if (request.method === 'POST' && url.pathname === '/internal/privacy-state') {
    const body = await deps.readJsonBody<{
      eventId: string;
      suppressedAttemptIds: string[];
      deletedCustomerIds: string[];
      mode?: 'append' | 'replace';
      retentionExpiresAtMs?: number;
      publishedStatus?: 'completed' | 'cancelled';
      publishedAtMs?: number;
    }>(request);
    const nowMs = Date.now();
    const retentionExpiresAtMs =
      typeof body.retentionExpiresAtMs === 'number' &&
      Number.isFinite(body.retentionExpiresAtMs)
        ? body.retentionExpiresAtMs
        : nowMs + DEFAULT_PRIVACY_RETENTION_MS;
    const publishedAtMs =
      typeof body.publishedAtMs === 'number' &&
      Number.isFinite(body.publishedAtMs)
        ? body.publishedAtMs
        : undefined;
    const snapshot = deps.engine.mergePrivacyState(
      body.eventId,
      body.suppressedAttemptIds,
      body.deletedCustomerIds,
      nowMs,
      body.mode ?? 'append',
      retentionExpiresAtMs,
      body.publishedStatus,
      publishedAtMs
    );
    await deps.ensureAlarmForEvent(body.eventId);
    const currentAlarm = await deps.storage.getAlarm();
    if (currentAlarm === null || retentionExpiresAtMs < currentAlarm) {
      await deps.storage.setAlarm(retentionExpiresAtMs);
    }
    if (deps.onPrivacyStateUpdated) {
      await deps.onPrivacyStateUpdated(body.eventId, snapshot);
    }
    return deps.jsonResponse({ applied: true, snapshot });
  }

  if (
    request.method === 'POST' &&
    url.pathname === '/internal/events-snapshot'
  ) {
    const snapshot = parseEventsSnapshotPayload(
      await deps.readJsonBody(request),
      Date.now()
    );
    const existing =
      await deps.storage.get<QuizEventsSnapshot>('events_snapshot');
    const existingRev = existing?.sourceUpdatedAtMs ?? existing?.updatedAtMs;
    const incomingRev = snapshot.sourceUpdatedAtMs ?? snapshot.updatedAtMs;
    if (existingRev !== undefined && incomingRev <= existingRev) {
      return deps.jsonResponse({
        ok: true,
        applied: false,
        merchantId: existing?.merchantId ?? snapshot.merchantId,
        updatedAtMs: existing?.updatedAtMs ?? snapshot.updatedAtMs,
      });
    }
    await deps.storage.put('events_snapshot', snapshot);
    return deps.jsonResponse({
      ok: true,
      applied: true,
      merchantId: snapshot.merchantId,
      eventCount: snapshot.events.length,
      updatedAtMs: snapshot.updatedAtMs,
    });
  }

  if (
    request.method === 'GET' &&
    url.pathname === '/internal/events-snapshot-raw'
  ) {
    const nowMs = Date.now();
    const snapshot =
      await deps.storage.get<QuizEventsSnapshot>('events_snapshot');
    if (!isEventsSnapshotFresh(snapshot, nowMs)) {
      return deps.jsonResponse(
        {
          error: 'No fresh cached quiz events snapshot',
          code: snapshot ? 'QUIZ_SNAPSHOT_STALE' : 'QUIZ_SNAPSHOT_NOT_FOUND',
        },
        404
      );
    }
    return deps.jsonResponse(snapshot, 200, { 'Cache-Control': 'no-store' });
  }

  if (
    request.method === 'GET' &&
    url.pathname === '/internal/events-snapshot'
  ) {
    const nowMs = Date.now();
    const snapshot =
      await deps.storage.get<QuizEventsSnapshot>('events_snapshot');
    if (!isEventsSnapshotFresh(snapshot, nowMs)) {
      return deps.jsonResponse(
        {
          error: 'No fresh cached quiz events snapshot',
          code: snapshot ? 'QUIZ_SNAPSHOT_STALE' : 'QUIZ_SNAPSHOT_NOT_FOUND',
        },
        404
      );
    }
    const limitParam = url.searchParams.get('limit');
    const offsetParam = url.searchParams.get('offset');
    const limit =
      limitParam !== null ? Number.parseInt(limitParam, 10) : undefined;
    const offset =
      offsetParam !== null ? Number.parseInt(offsetParam, 10) : undefined;
    const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
    if (snapshot.hasActiveTestEvents) {
      headers['X-Baci-Quiz-Has-Test-Events'] = '1';
    }
    return deps.jsonResponse(
      projectEventsSnapshotAtTime(snapshot, nowMs, { limit, offset }),
      200,
      headers
    );
  }

  if (request.method === 'GET' && url.pathname === '/internal/sync-cursor') {
    const cursor =
      (await deps.storage.get<string | null>('sync_cursor')) ?? null;
    return deps.jsonResponse({ cursor });
  }

  if (request.method === 'POST' && url.pathname === '/internal/sync-cursor') {
    const body = await deps.readJsonBody<{
      cursor?: string | null;
      expectedCursor?: string | null;
    }>(request);
    const current =
      (await deps.storage.get<string | null>('sync_cursor')) ?? null;
    if (body.expectedCursor !== undefined && current !== body.expectedCursor) {
      return deps.jsonResponse({ ok: true, applied: false, cursor: current });
    }
    const cursor =
      typeof body.cursor === 'string' && body.cursor.trim().length > 0
        ? body.cursor.trim()
        : null;
    if (cursor === null) {
      await deps.storage.delete('sync_cursor');
    } else {
      await deps.storage.put('sync_cursor', cursor);
    }
    return deps.jsonResponse({ ok: true, applied: true, cursor });
  }

  if (
    request.method === 'POST' &&
    url.pathname === '/internal/edge-admission'
  ) {
    const body = await deps.readJsonBody<EdgeAdmissionRequest>(request);
    const outcome = await admitEdgePlayerInCoordinator({
      storage: deps.storage,
      controlState: deps.engine.getControlState(body.eventId),
      input: body,
    });
    return outcome.ok
      ? deps.jsonResponse({
          admitted: true,
          admissionId: outcome.admissionId,
          reused: outcome.reused,
        })
      : deps.jsonResponse(
          { error: outcome.error, code: outcome.code },
          outcome.status
        );
  }

  if (request.method === 'POST' && url.pathname === '/internal/edge-claim') {
    const outcome = await claimAtomicKeyInShard(
      deps.storage,
      await deps.readJsonBody<EdgeShardClaimRequest>(request)
    );
    return outcome.ok
      ? deps.jsonResponse(outcome)
      : deps.jsonResponse(
          { error: outcome.error, code: outcome.code },
          outcome.status
        );
  }

  if (
    request.method === 'POST' &&
    url.pathname === '/internal/edge-claim-purge'
  ) {
    const body = await deps.readJsonBody<{
      key: string;
      expectedOwnerId?: string;
      readOnly?: boolean;
      installDeletionFenceKey?: string;
      fenceNowMs?: number;
    }>(request);
    if (!body?.key || typeof body.key !== 'string') {
      return deps.jsonResponse(
        { error: 'key is required', code: 'QUIZ_INVALID_INPUT' },
        400
      );
    }
    return deps.jsonResponse(
      await purgeAtomicKeyInShard(
        deps.storage,
        body.key,
        body.expectedOwnerId,
        body.readOnly,
        body.installDeletionFenceKey,
        body.fenceNowMs
      )
    );
  }

  return null;
}
