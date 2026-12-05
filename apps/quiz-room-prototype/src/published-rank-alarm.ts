import type { QuizControlStateStore } from './control-state';
import type { LiveRankIndexEngine } from './live-rank';
import { rankModerationKey } from './published-rank-projection';
import type { PublishedRankPublisher } from './published-rank-publisher';
import { rankProjectionPolling } from './rank-projection-polling';
import { RankProjectionReplicaError } from './rank-projection-transfer';
import { assertReadSourceFresh } from './read-fanout';
import { rankProjectionTimingSchema } from './schemas/rank-projection-start';

const PROJECTION_COALESCE_MS = 5_000;
const PROJECTION_DRAIN_MS = 250;
const PROJECTION_RETRY_MS = 5_000;
const SETTLEMENT_POLL_MS = 60_000;
const UNSCHEDULED_EVENT_MS = 30 * 60 * 1000;
const EVENT_KEY = 'rank-projection-event';

interface ProjectionEvent {
  eventId: string;
  stopAtMs: number;
  startAtMs?: number;
  scheduled: boolean;
}

interface ProjectionAlarmStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: ProjectionEvent): Promise<void>;
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
}

function pollingDeadline(event: ProjectionEvent) {
  return (
    event.stopAtMs +
    (event.scheduled ? rankProjectionPolling.settlementWindowMs : 0)
  );
}

async function armEarlier(
  storage: Pick<ProjectionAlarmStorage, 'getAlarm' | 'setAlarm'>,
  atMs: number
) {
  const current = await storage.getAlarm();
  if (current === null || current > atMs) await storage.setAlarm(atMs);
}

export async function deferPausedRankProjection(
  storage: Pick<ProjectionAlarmStorage, 'get' | 'getAlarm' | 'setAlarm'>
) {
  const event = await storage.get<ProjectionEvent>(EVENT_KEY);
  if (!event) return;
  const now = Date.now();
  const deadline = pollingDeadline(event);
  if (now >= deadline) return;
  await armEarlier(
    storage,
    Math.min(
      deadline,
      Math.max(
        now + SETTLEMENT_POLL_MS,
        (event.startAtMs ?? 0) - PROJECTION_COALESCE_MS
      )
    )
  );
}

export class PublishedRankAlarm {
  private event?: ProjectionEvent;
  private running?: Promise<void>;

  constructor(
    private readonly storage: ProjectionAlarmStorage,
    private readonly publisher: PublishedRankPublisher,
    private readonly engine: LiveRankIndexEngine,
    private readonly control: QuizControlStateStore,
    private readonly refreshControlState: (eventId: string) => Promise<void>
  ) {}

  async schedule(
    eventId: string,
    timing?: { startsAtMs: number; endsAtMs: number }
  ) {
    if (timing) rankProjectionTimingSchema.parse(timing);
    const previous = await this.readEvent();
    if (previous && previous.eventId !== eventId)
      throw new Error('Quiz rank projection event changed');
    let event = previous;
    if (!previous || (timing && !previous.scheduled)) {
      event = {
        eventId,
        stopAtMs:
          timing === undefined
            ? Date.now() + UNSCHEDULED_EVENT_MS
            : timing.endsAtMs + rankProjectionPolling.fastAfterEventMs,
        startAtMs: timing?.startsAtMs,
        scheduled: timing !== undefined,
      };
      await this.storage.put(EVENT_KEY, event);
      this.event = event;
    }
    if (!event) return;
    const now = Date.now();
    if (now >= event.stopAtMs) {
      await this.continuePolling(event, PROJECTION_COALESCE_MS);
      return;
    }
    await this.arm(
      Math.max(
        now + PROJECTION_COALESCE_MS,
        (event.startAtMs ?? 0) - PROJECTION_COALESCE_MS
      )
    );
  }

  run(): Promise<void> {
    if (!this.running) {
      this.running = this.tick().finally(() => {
        this.running = undefined;
      });
    }
    return this.running;
  }

  private async readEvent() {
    this.event ??= await this.storage.get<ProjectionEvent>(EVENT_KEY);
    return this.event;
  }

  private async arm(atMs: number) {
    await armEarlier(this.storage, atMs);
  }

  private async continuePolling(event: ProjectionEvent, fastDelay: number) {
    const nowMs = Date.now();
    if (nowMs < event.stopAtMs) {
      await this.arm(nowMs + fastDelay);
    } else if (
      event.scheduled &&
      nowMs < event.stopAtMs + rankProjectionPolling.settlementWindowMs
    ) {
      await this.arm(nowMs + SETTLEMENT_POLL_MS);
    }
  }

  private async tick() {
    const event = await this.readEvent();
    if (!event) return;
    const { eventId } = event;
    if (Date.now() >= pollingDeadline(event)) return;
    let stage = 'prepare';
    try {
      await this.refreshControlState(eventId);
      const snapshot = this.control.getSnapshot();
      const nowMs = Date.now();
      assertReadSourceFresh(snapshot, nowMs);
      if (!this.control.isFresh(nowMs))
        throw new Error('Unable to verify quiz rank projection control');
      const publication = this.control.getPublishedEvent(eventId);
      if (
        this.control.isEventCancelled(eventId) ||
        publication?.eventStatus === 'cancelled' ||
        publication?.publicationVersion
      )
        return;
      if (!this.publisher.hasPending(eventId)) {
        const moderation = await rankModerationKey(eventId, snapshot);
        if (snapshot !== this.control.getSnapshot())
          throw new Error('Quiz rank projection control changed');
        this.publisher.prepare(
          eventId,
          this.engine.getProjectionSource(eventId),
          moderation,
          nowMs
        );
      }
      stage = 'drain';
      await this.publisher.advance(eventId);
    } catch (error) {
      console.warn('[quiz] Published ranks awaiting retry', {
        eventId,
        stage,
        ...(error instanceof RankProjectionReplicaError && {
          replicaOperation: error.operation,
          replicaStatus: error.status,
        }),
      });
      await this.continuePolling(event, PROJECTION_RETRY_MS);
      return;
    }
    if (this.publisher.hasPending(eventId))
      await this.arm(Date.now() + PROJECTION_DRAIN_MS);
    else await this.continuePolling(event, PROJECTION_COALESCE_MS);
  }
}
