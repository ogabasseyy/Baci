import { z } from 'zod';
import type { QuizControlStateSnapshot } from './contracts';
import type { RoomStorageBackend } from './sqlite-adapter';

const sourceSchema = z.object({
  confirmedAtMs: z.number().int().positive(),
  cancelled: z.boolean(),
  admissionClosed: z.boolean(),
  revokedTesterKeys: z.array(z.string()),
  blockedCustomerKeys: z.array(z.string()),
  deletedCustomerIds: z.array(z.string()),
  disqualifiedAttemptIds: z.array(z.string()),
  suppressedAttemptIds: z.array(z.string()),
});
export type SourceControl = z.infer<typeof sourceSchema>;
export async function readSourceControl(
  env: {
    SUPABASE_URL?: string;
    SUPABASE_ANON_KEY?: string;
    QUIZ_BATCH_WORKER_JWT?: string;
  },
  eventId: string,
  fetchImpl: typeof fetch = fetch
) {
  if (!env.SUPABASE_URL?.startsWith('https://') || !env.QUIZ_BATCH_WORKER_JWT)
    throw new Error('Quiz control source unconfigured');
  const response = await fetchImpl(
    new URL('/rest/v1/rpc/read_quiz_edge_source_control_v2', env.SUPABASE_URL),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.QUIZ_BATCH_WORKER_JWT}`,
        apikey: env.SUPABASE_ANON_KEY ?? env.QUIZ_BATCH_WORKER_JWT,
      },
      body: JSON.stringify({ p_event_id: eventId }),
      signal: AbortSignal.timeout(3500),
    }
  );
  if (!response.ok) throw new Error('Quiz control source unavailable');
  return sourceSchema.parse(await response.json());
}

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
