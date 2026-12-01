import type { QuizControlStateSnapshot } from './contracts';
import { isControlStateFresh } from './control-state';
import type { EventCoordinatorEngine } from './coordinator';

export interface CoordinatorAlarmStorageLike {
  getAlarm?: () => Promise<number | null>;
  setAlarm?: (scheduledTime: number | Date) => Promise<void>;
}

const ALARM_FALLBACK_RETRY_MS = 15_000;
const LIFECYCLE_INITIAL_REFRESH_MS = 30_000;
const LIFECYCLE_POST_CLOSE_GRACE_MS = 2_000;

/**
 * Coordinates Durable Object alarm scheduling and self-healing for
 * `EventCoordinatorDO`. Tracks in-flight alarm execution so seal-time
 * control-state callbacks cannot install a 1-second alarm that overrides
 * exponential retry backoff.
 */
export class CoordinatorAlarmController {
  private readonly storage: CoordinatorAlarmStorageLike;
  private readonly engine: EventCoordinatorEngine;
  private alarmRunning = false;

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
    if (this.alarmRunning) return;
    const targetMs = this.engine.getPendingLifecycleTargetMs(eventId, nowMs);
    if (targetMs !== null) {
      await this.scheduleEarlier(targetMs);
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

  async runAlarm(nowMs = Date.now()): Promise<void> {
    this.alarmRunning = true;
    try {
      const { nextAlarmAtMs } = await this.engine.tickLifecycle(nowMs);
      if (nextAlarmAtMs !== null) {
        await this.scheduleEarlier(nextAlarmAtMs);
      }
    } catch (error) {
      console.error('[EventCoordinatorDO] alarm tick failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      await this.scheduleEarlier(nowMs + ALARM_FALLBACK_RETRY_MS);
    } finally {
      this.alarmRunning = false;
    }
  }
}
