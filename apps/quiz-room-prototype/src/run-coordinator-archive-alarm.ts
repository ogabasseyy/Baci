import { type ArchiveRetry, continueArchiveSettlement } from './archive-alarm';
import type {
  ArchiveSettlement,
  ArchiveSettlementServices,
} from './archive-settlement';
import type { EventCoordinatorEngine } from './coordinator';
import { rankProjectionPolling } from './rank-projection-polling';

const CONTROL_HEARTBEAT_MS = 30_000;
const SOURCE_CHECK_KEY = 'archive-control-source-check';

function needsProvisionalControl(
  eventId: string,
  control: ReturnType<EventCoordinatorEngine['getControlState']>
) {
  const publication = control?.publishedEvents[eventId];
  return (
    !control?.cancelledEvents[eventId] &&
    publication?.eventStatus !== 'cancelled' &&
    !publication?.publicationVersion
  );
}

export async function runCoordinatorArchiveAlarm({
  archive,
  coordinator,
  sourceEvent,
  storage,
  schedule,
  confirmSource,
  getServices,
  clock = Date.now,
}: {
  archive: Pick<ArchiveSettlement, 'pendingEvent' | 'advance'>;
  coordinator: Pick<
    EventCoordinatorEngine,
    | 'getArchiveAlarmEvent'
    | 'getSnapshot'
    | 'getControlState'
    | 'refreshControlStateFreshness'
  >;
  sourceEvent?: string;
  confirmSource: (eventId: string) => Promise<void>;
  storage: Pick<DurableObjectStorage, 'get' | 'put' | 'delete'>;
  schedule: (at: number) => Promise<void>;
  getServices: () => ArchiveSettlementServices;
  clock?: () => number;
}) {
  const archiveEventId = archive.pendingEvent();
  const event = coordinator.getArchiveAlarmEvent(archiveEventId);
  if (!event) return;
  const { eventId } = event;

  const control = coordinator.getControlState(eventId);
  let nextHeartbeat: number | undefined;
  const now = clock();
  const heartbeatDeadline =
    event.endsAtMs +
    rankProjectionPolling.fastAfterEventMs +
    rankProjectionPolling.settlementWindowMs;
  if (
    event.sealMode !== 'cancelled' &&
    now < heartbeatDeadline &&
    needsProvisionalControl(eventId, control)
  ) {
    nextHeartbeat = (control?.updatedAtMs ?? 0) + CONTROL_HEARTBEAT_MS;
    if (nextHeartbeat <= now) {
      coordinator.refreshControlStateFreshness(eventId, now);
      nextHeartbeat = now + CONTROL_HEARTBEAT_MS;
    }
    if (sourceEvent === eventId) {
      const sourceDue =
        (control?.sourceConfirmedAtMs ?? 0) + CONTROL_HEARTBEAT_MS;
      let nextSource = sourceDue;
      if (sourceDue <= now) {
        const attemptedAt = await storage.get<number>(SOURCE_CHECK_KEY);
        nextSource = (attemptedAt ?? 0) + CONTROL_HEARTBEAT_MS;
        if (nextSource <= now) {
          await storage.put(SOURCE_CHECK_KEY, now);
          nextSource = now + CONTROL_HEARTBEAT_MS;
          try {
            await confirmSource(eventId);
          } catch {
            console.warn(
              '[EventCoordinatorDO] archive control source unavailable'
            );
          }
        }
      }
      nextHeartbeat = Math.min(nextHeartbeat, nextSource);
    }
  }

  if (archiveEventId && event.allRoomsSealed) {
    let snapshot: Awaited<ReturnType<EventCoordinatorEngine['getSnapshot']>>;
    await continueArchiveSettlement({
      clock,
      pending: () => !!archive.pendingEvent(),
      loadRetry: () => storage.get<ArchiveRetry>('archive-retry'),
      saveRetry: async (value) => {
        if (value) {
          await storage.put('archive-retry', value);
          console.warn('[EventCoordinatorDO] Archive settlement deferred', {
            eventId,
            ...value,
          });
        } else await storage.delete('archive-retry');
      },
      schedule,
      step: async () => {
        snapshot ??= await coordinator.getSnapshot(eventId);
        const services = getServices();
        const cancelled = Boolean(
          coordinator.getControlState(eventId)?.cancelledEvents[eventId]
        );
        await archive.advance({ ...snapshot, cancelled }, services);
      },
    });
  }
  if (
    nextHeartbeat !== undefined &&
    nextHeartbeat < heartbeatDeadline &&
    (!event.allRoomsSealed || archive.pendingEvent() === eventId) &&
    needsProvisionalControl(eventId, coordinator.getControlState(eventId))
  ) {
    await schedule(nextHeartbeat);
  }
}
