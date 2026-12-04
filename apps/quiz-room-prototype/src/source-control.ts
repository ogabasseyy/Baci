import type { QuizControlStateSnapshot } from './contracts';
import type { SourceControl } from './read-source-control';
import type { RoomStorageBackend } from './sqlite-adapter';

export class SourceControlStore {
  constructor(private readonly storage: RoomStorageBackend) {
    storage.exec(
      'CREATE TABLE IF NOT EXISTS coordinator_source_control(event_id TEXT PRIMARY KEY, confirmed INTEGER NOT NULL, body TEXT NOT NULL)'
    );
  }
  record(eventId: string, next: SourceControl) {
    this.storage.exec(
      'INSERT INTO coordinator_source_control(event_id,confirmed,body) VALUES (?,?,?) ON CONFLICT(event_id) DO UPDATE SET confirmed=excluded.confirmed, body=excluded.body WHERE excluded.confirmed>confirmed',
      eventId,
      next.confirmedAtMs,
      JSON.stringify(next)
    );
  }
  apply(
    eventId: string,
    base: QuizControlStateSnapshot | null
  ): QuizControlStateSnapshot | null {
    if (!base) return null;
    const row = this.storage.exec<{ body: string }>(
      'SELECT body FROM coordinator_source_control WHERE event_id=?',
      eventId
    ).rows[0];
    if (!row) return base;
    const s = JSON.parse(row.body) as SourceControl;
    const union = (a: readonly string[], b: readonly string[]) =>
      Array.from(new Set([...a, ...b]));
    return {
      ...base,
      sourceConfirmedAtMs: s.confirmedAtMs,
      admissionClosed: s.admissionClosed,
      admissionAgeBlockedCustomerIds: s.admissionAgeBlockedCustomerIds,
      admissionEmailRevisionByCustomer: s.admissionEmailRevisionByCustomer,
      revokedTesterKeys: union(base.revokedTesterKeys, s.revokedTesterKeys),
      updatedAtMs: Math.max(base.updatedAtMs, s.confirmedAtMs),
      cancelledEvents: s.cancelled
        ? {
            ...base.cancelledEvents,
            [eventId]: { cancelledAtMs: s.confirmedAtMs },
          }
        : base.cancelledEvents,
      blockedCustomerKeys: union(
        base.blockedCustomerKeys,
        s.blockedCustomerKeys
      ),
      deletedCustomerIds: union(base.deletedCustomerIds, s.deletedCustomerIds),
      disqualifiedAttemptIds: union(
        base.disqualifiedAttemptIds,
        s.disqualifiedAttemptIds
      ),
      suppressedAttemptIds: union(
        base.suppressedAttemptIds,
        s.suppressedAttemptIds
      ),
    };
  }
}
