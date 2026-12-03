import { isDeepStrictEqual } from 'node:util';
import { QuizRoomError } from './contracts';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import type { QuizEventsSnapshot } from './events-edge-cache';
import {
  eventsSnapshotIdKey,
  eventsSnapshotSlugKey,
  getSnapshotRevision,
  type QuizEventsKvNamespace,
  readStoredEventsSnapshot,
} from './events-kv-store';

function kvStatus(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  for (const value of [
    'status' in error && error.status,
    'code' in error && error.code,
  ]) {
    if (
      (typeof value === 'string' || typeof value === 'number') &&
      /^[45]\d\d$/.test(String(value))
    )
      return String(value);
  }
  if (!('message' in error) || typeof error.message !== 'string')
    return undefined;
  if (/\b429 Too Many Requests\b/i.test(error.message)) return '429';
  return /^KV (?:PUT|GET) failed:\s*([45]\d\d)\b/i.exec(error.message)?.[1];
}

export class CoordinatorEventsSnapshotWriter {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: Pick<CoordinatorEdgeStorageLike, 'get' | 'put'>,
    private readonly key?: string,
    private readonly getMirrorKv?: () => QuizEventsKvNamespace | undefined
  ) {}

  publish(incoming: QuizEventsSnapshot) {
    const write = this.pending.then(() => this.write(incoming));
    // A failed write leaves its checkpoint unset and the queue usable.
    this.pending = write.catch(() => undefined);
    return write;
  }

  private async write(incoming: QuizEventsSnapshot) {
    if (
      this.key !== eventsSnapshotIdKey(incoming.merchantId) &&
      (!incoming.merchantSlug ||
        this.key !== eventsSnapshotSlugKey(incoming.merchantSlug))
    ) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'Events snapshot does not match the coordinator alias',
        400
      );
    }

    const existing =
      await this.storage.get<QuizEventsSnapshot>('events_snapshot');
    const applied =
      !existing ||
      getSnapshotRevision(incoming) > getSnapshotRevision(existing);
    const snapshot = applied ? incoming : existing;
    if (applied) await this.storage.put('events_snapshot', snapshot);

    const mirrored = await this.mirror(snapshot);

    return {
      ok: true,
      applied,
      mirrored,
      merchantId: snapshot.merchantId,
      eventCount: snapshot.events.length,
      updatedAtMs: snapshot.updatedAtMs,
      snapshot,
    };
  }

  private async mirror(
    snapshot: QuizEventsSnapshot
  ): Promise<boolean | undefined> {
    const kv = this.getMirrorKv?.();
    if (!kv || !this.key) return undefined;
    const revision = getSnapshotRevision(snapshot);
    const mirroredRevision = await this.storage.get<number>(
      'events_snapshot_mirrored_revision'
    );
    const serialized = JSON.stringify(snapshot);
    let operation = 'verify';
    try {
      if (mirroredRevision === revision) {
        // Verify identity and revision independently of age. Retrying the same
        // publication must never extend the schedule's reader freshness.
        const result = await readStoredEventsSnapshot(kv, this.key);
        const stored = result.status === 'hit' ? result.snapshot : undefined;
        if (
          stored &&
          stored.merchantId === snapshot.merchantId &&
          stored.merchantSlug === snapshot.merchantSlug &&
          stored.updatedAtMs === snapshot.updatedAtMs &&
          getSnapshotRevision(stored) === revision &&
          !!stored.hasActiveTestEvents === !!snapshot.hasActiveTestEvents &&
          isDeepStrictEqual(stored.events, snapshot.events)
        )
          return true;
      }
      operation = 'put';
      try {
        await kv.put(this.key, serialized, { expirationTtl: 600 });
      } catch (error) {
        // This alias has one serialized writer. One full same-key window
        // covers a collision with its preceding publication or a DO restart.
        if (kvStatus(error) !== '429') throw error;
        const delayMs = 1050 + Math.floor(Math.random() * 100);
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        const latest =
          await this.storage.get<QuizEventsSnapshot>('events_snapshot');
        if (!isDeepStrictEqual(latest, snapshot)) return false;
        await kv.put(this.key, serialized, { expirationTtl: 600 });
      }
    } catch (error) {
      console.warn('Quiz schedule KV mirror failed', {
        alias: this.key,
        revision,
        operation,
        status: kvStatus(error) ?? 'unknown',
      });
      return false;
    }
    await this.storage.put('events_snapshot_mirrored_revision', revision);
    return true;
  }
}
