import { QuizRoomError } from './contracts';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import type { QuizEventsSnapshot } from './events-edge-cache';
import {
  eventsSnapshotIdKey,
  eventsSnapshotSlugKey,
  getSnapshotRevision,
  type QuizEventsKvNamespace,
  readEventsSnapshotFromKv,
} from './events-kv-store';

export class CoordinatorEventsSnapshotWriter {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: Pick<CoordinatorEdgeStorageLike, 'get' | 'put'>,
    private readonly key?: string,
    private readonly kv?: QuizEventsKvNamespace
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
    if (!this.kv || !this.key) return undefined;
    const revision = getSnapshotRevision(snapshot);
    const mirroredRevision = await this.storage.get<number>(
      'events_snapshot_mirrored_revision'
    );
    const serialized = JSON.stringify(snapshot);
    let operation = 'verify';
    try {
      if (mirroredRevision === revision) {
        const stored = await readEventsSnapshotFromKv(
          this.kv,
          this.key,
          snapshot.updatedAtMs
        );
        if (
          stored.status === 'hit' &&
          stored.snapshot.merchantId === snapshot.merchantId &&
          stored.snapshot.merchantSlug === snapshot.merchantSlug &&
          stored.snapshot.updatedAtMs === snapshot.updatedAtMs &&
          getSnapshotRevision(stored.snapshot) === revision
        )
          return true;
      }
      operation = 'put';
      try {
        await this.kv.put(this.key, serialized);
      } catch (error) {
        // This alias has one serialized writer. One full same-key window
        // covers a collision with its preceding publication or a DO restart.
        if (!(error instanceof Error && /\b429\b/.test(error.message)))
          throw error;
        await new Promise<void>((resolve) => setTimeout(resolve, 1050));
        await this.kv.put(this.key, serialized);
      }
    } catch (error) {
      const status =
        error instanceof Error
          ? /\b([45]\d\d)\b/.exec(error.message)?.[1]
          : undefined;
      console.warn('Quiz schedule KV mirror failed', {
        alias: this.key,
        revision,
        operation,
        status: status ?? 'unknown',
      });
      return false;
    }
    await this.storage.put('events_snapshot_mirrored_revision', revision);
    return true;
  }
}
