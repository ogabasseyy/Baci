import { type ArchiveRetry, continueArchiveSettlement } from './archive-alarm';
import type {
  ArchiveSettlement,
  ArchiveSettlementServices,
} from './archive-settlement';
import type { EventCoordinatorEngine } from './coordinator';

export async function runCoordinatorArchiveAlarm({
  archive,
  coordinator,
  storage,
  schedule,
  getServices,
  clock = Date.now,
}: {
  archive: Pick<ArchiveSettlement, 'pendingEvent' | 'advance'>;
  coordinator: Pick<EventCoordinatorEngine, 'getSnapshot' | 'getControlState'>;
  storage: Pick<DurableObjectStorage, 'get' | 'put' | 'delete'>;
  schedule: (at: number) => Promise<void>;
  getServices: () => ArchiveSettlementServices;
  clock?: () => number;
}) {
  const eventId = archive.pendingEvent();
  if (!eventId) return;
  const snapshot = await coordinator.getSnapshot(eventId);
  if (!snapshot.allRoomsSealed) return;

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
      const services = getServices();
      const cancelled = Boolean(
        coordinator.getControlState(eventId)?.cancelledEvents[eventId]
      );
      await archive.advance({ ...snapshot, cancelled }, services);
    },
  });
}
