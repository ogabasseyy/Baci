import type { QuizControlStateSnapshot } from './contracts';
import { isControlStateFresh } from './control-state';
import type {
  CoordinatorStateSnapshot,
  EventCoordinatorEngine,
} from './coordinator';
import { LIFECYCLE_BATCH_CONTINUE_DELAY_MS } from './coordinator-lifecycle';

export interface CoordinatorAlarmStorageLike {
  getAlarm?: () => Promise<number | null>;
  setAlarm?: (scheduledTime: number | Date) => Promise<void>;
}

const ALARM_FALLBACK_RETRY_MS = 15_000;
const LIFECYCLE_INITIAL_REFRESH_MS = 30_000;
const LIFECYCLE_POST_CLOSE_GRACE_MS = 2_000;

/**
 * Coordinates Durable Object alarm scheduling and self-healing for
 * `EventCoordinatorDO`. Suppresses self-heal alarm writes while an alarm or
 * manual sweep is in flight and never overwrites an already-armed alarm during
 * self-heal reads so exponential retry backoff is preserved.
 */
export class CoordinatorAlarmController {
  private readonly storage: CoordinatorAlarmStorageLike;
  private readonly engine: EventCoordinatorEngine;
  private sweepSuppressCount = 0;

  constructor(
    storage: CoordinatorAlarmStorageLike,
    engine: EventCoordinatorEngine
  ) {
    this.storage = storage;
    this.engine = engine;
  }

  async scheduleEarlier(targetMs: number): Promise<void> {
    if (
      !Number.isFinite(targetMs) ||
      typeof this.storage.setAlarm !== 'function'
    ) {
      return;
    }
    const existing =
      typeof this.storage.getAlarm === 'function'
        ? await this.storage.getAlarm()
        : null;
    if (existing === null || existing > targetMs) {
      await this.storage.setAlarm(targetMs);
    }
  }

  async scheduleForEndsAt(endsAtMs: number, nowMs = Date.now()): Promise<void> {
    await this.scheduleEarlier(
      Math.min(
        nowMs + LIFECYCLE_INITIAL_REFRESH_MS,
        endsAtMs + LIFECYCLE_POST_CLOSE_GRACE_MS
      )
    );
  }

  async ensureForEvent(eventId: string, nowMs = Date.now()): Promise<void> {
    if (
      this.sweepSuppressCount > 0 ||
      typeof this.storage.setAlarm !== 'function'
    ) {
      return;
    }
    const existing =
      typeof this.storage.getAlarm === 'function'
        ? await this.storage.getAlarm()
        : null;
    if (existing !== null) return;
    const targetMs = this.engine.getPendingLifecycleTargetMs(eventId, nowMs);
    if (targetMs !== null && Number.isFinite(targetMs)) {
      await this.storage.setAlarm(targetMs);
    }
  }

  async readControlStateWithSelfHeal(
    eventId: string,
    nowMs = Date.now()
  ): Promise<QuizControlStateSnapshot | null> {
    await this.ensureForEvent(eventId, nowMs);
    let snapshot = this.engine.getControlState(eventId);
    if (
      (!snapshot || !isControlStateFresh(snapshot, nowMs)) &&
      this.engine.isActiveUnsealedEvent(eventId, nowMs)
    ) {
      snapshot = this.engine.refreshControlStateFreshness(eventId, nowMs);
    }
    return snapshot;
  }

  async runManualSweep(
    sweep: () => Promise<CoordinatorStateSnapshot>
  ): Promise<CoordinatorStateSnapshot> {
    this.sweepSuppressCount += 1;
    try {
      const snapshot = await sweep();
      if (!snapshot.allRoomsSealed) {
        await this.scheduleEarlier(
          Date.now() +
            (snapshot.archiveInProgress
              ? LIFECYCLE_BATCH_CONTINUE_DELAY_MS
              : ALARM_FALLBACK_RETRY_MS)
        );
      }
      return snapshot;
    } finally {
      this.sweepSuppressCount -= 1;
    }
  }

  async runAlarm(clock: () => number = Date.now): Promise<void> {
    this.sweepSuppressCount += 1;
    const startedAtMs = clock();
    try {
      const { nextAlarmAtMs } = await this.engine.tickLifecycle(startedAtMs, {
        clock,
      });
      if (nextAlarmAtMs !== null) {
        await this.scheduleEarlier(nextAlarmAtMs);
      }
    } catch (error) {
      console.error('[EventCoordinatorDO] alarm tick failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      await this.scheduleEarlier(
        Math.max(startedAtMs, clock()) + ALARM_FALLBACK_RETRY_MS
      );
    } finally {
      this.sweepSuppressCount -= 1;
    }
  }
}
