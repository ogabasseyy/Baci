import { isDeepStrictEqual } from 'node:util';
import { QuizRoomError } from './contracts';
import type { EdgeOffloadRouteDeps } from './edge-offload-routes';
import {
  parseEventsSnapshotPayload,
  type QuizEventsSnapshot,
} from './events-edge-cache';
import { deleteCachedRawSnapshot } from './events-edge-query';
import {
  eventsSnapshotIdKey,
  eventsSnapshotSlugKey,
  parseStoredEventsSnapshot,
} from './events-kv-store';
import { scheduleMerchantIdSchema } from './schemas/schedule-merchant-id';
import { snapshotReceiptSchema } from './schemas/snapshot-receipt';
import { verifyQuizPublicationAuth } from './ticket';

async function readSnapshotReceipt(response: Response) {
  const receipt = snapshotReceiptSchema.safeParse(
    await response.json().catch(() => undefined)
  );
  if (!receipt.success)
    throw new QuizRoomError(
      'QUIZ_SNAPSHOT_INVALID',
      'Invalid coordinator receipt',
      503
    );
  return receipt.data;
}

export async function publishEventsSnapshot(
  request: Request,
  deps: EdgeOffloadRouteDeps
) {
  verifyQuizPublicationAuth(
    request.headers.get('Authorization'),
    deps.coordinatorSecret,
    deps.publicationSecret
  );
  const snapshot = parseEventsSnapshotPayload(
    await deps.readJsonBody(request),
    Date.now()
  );
  if (!scheduleMerchantIdSchema.safeParse(snapshot.merchantId).success)
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'A merchant UUID is required',
      400
    );
  const writeAlias = (key: string, value: QuizEventsSnapshot) =>
    deps
      .getCoordinatorStub(key)
      .fetch('https://coord.internal/internal/events-snapshot', {
        method: 'POST',
        body: JSON.stringify(value),
      });

  const idKey = eventsSnapshotIdKey(snapshot.merchantId);
  const primary = await writeAlias(idKey, snapshot);
  if (!primary.ok) return primary;
  if (!deps.eventsKv) deleteCachedRawSnapshot(idKey);
  const receipt = await readSnapshotReceipt(primary);
  let stored: unknown = receipt.snapshot;
  if (!stored) {
    // During a rolling deploy the prior coordinator returns only a receipt.
    const raw = await deps
      .getCoordinatorStub(idKey)
      .fetch('https://coord.internal/internal/events-snapshot-raw');
    if (raw.status === 404)
      throw new QuizRoomError(
        'QUIZ_COORDINATOR_UPGRADE_REQUIRED',
        'Upgrade the coordinator or publish a fresh canonical schedule',
        503
      );
    if (!raw.ok) return raw;
    stored = await raw.json().catch(() => undefined);
  }

  const authoritativeSnapshot = parseStoredEventsSnapshot(stored, idKey);
  if (!authoritativeSnapshot) {
    throw new QuizRoomError(
      'QUIZ_SNAPSHOT_INVALID',
      'Invalid coordinator snapshot',
      503
    );
  }
  if (deps.eventsKv && receipt.mirrored === true)
    deleteCachedRawSnapshot(idKey);
  let slugMirrored: boolean | undefined = true;
  if (authoritativeSnapshot.merchantSlug) {
    const slugKey = eventsSnapshotSlugKey(authoritativeSnapshot.merchantSlug);
    let alias: Response;
    try {
      alias = await writeAlias(slugKey, authoritativeSnapshot);
    } catch {
      throw new QuizRoomError(
        'QUIZ_SNAPSHOT_MIRROR_FAILED',
        'The slug coordinator is unavailable',
        503
      );
    }
    if (!alias.ok) {
      if (alias.status === 400) return alias;
      throw new QuizRoomError(
        'QUIZ_SNAPSHOT_MIRROR_FAILED',
        'The slug schedule could not be published',
        503
      );
    }
    if (!deps.eventsKv) deleteCachedRawSnapshot(slugKey);
    const slugReceipt = await readSnapshotReceipt(alias);
    slugMirrored = slugReceipt.mirrored;
    if (slugReceipt.snapshot !== undefined || !slugReceipt.applied) {
      let slugSnapshot = slugReceipt.snapshot;
      if (slugSnapshot === undefined) {
        const raw = await deps
          .getCoordinatorStub(slugKey)
          .fetch('https://coord.internal/internal/events-snapshot-raw');
        if (raw.ok) slugSnapshot = await raw.json().catch(() => undefined);
      }
      if (
        !isDeepStrictEqual(
          parseStoredEventsSnapshot(slugSnapshot, slugKey),
          authoritativeSnapshot
        )
      )
        slugMirrored = false;
    }
    if (deps.eventsKv && slugMirrored === true)
      deleteCachedRawSnapshot(slugKey);
  }
  if (
    receipt.mirrored === false ||
    slugMirrored === false ||
    (deps.requireEventsKvMirror &&
      (receipt.mirrored !== true || slugMirrored !== true))
  ) {
    throw new QuizRoomError(
      'QUIZ_SNAPSHOT_MIRROR_FAILED',
      'Failed to mirror the quiz events snapshot',
      503
    );
  }
  return deps.jsonResponse({
    ok: true,
    applied: receipt.applied,
    merchantId: authoritativeSnapshot.merchantId,
    eventCount: authoritativeSnapshot.events.length,
    updatedAtMs: authoritativeSnapshot.updatedAtMs,
    sourceUpdatedAtMs: authoritativeSnapshot.sourceUpdatedAtMs,
  });
}
