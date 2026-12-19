import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import type { JumiaCreateFinalize } from './jumia-create-prepare';
import type { JumiaCreateCommitFrame } from './jumia-create-product-transport';
import type {
  JumiaCreateCheckpoint,
  JumiaCreateSettlementEvidence,
  JumiaCreateSettlementRead,
  JumiaCreateSettlementWork,
} from './jumia-create-settlement';

type Result = Readonly<{ command: string; rows: readonly unknown[] }>;
type Disposition = 'reuse' | 'discard';
type Session = Readonly<{
  /** Resolve once the statement's raw ReadyForQuery is available. */
  query: (text: string, values?: unknown[]) => Promise<Result>;
  getTransactionStatus: () => 'T' | 'I' | 'E' | null;
  /** Synchronously release idle clients or physically destroy uncertain ones. */
  dispose: (disposition: Disposition) => boolean;
}>;
export type AcquireCreateSession = (
  signal: AbortSignal
) => Promise<Session | null>;

const ADMIT =
  'SELECT jumia_create_private.commit_create_attempt($1::jsonb) AS receipt';
const BEGIN = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';

function scalar(result: Result | null, command: string, key: string): unknown {
  if (
    result?.command !== command ||
    !Array.isArray(result.rows) ||
    result.rows.length !== 1
  )
    return undefined;
  const row: unknown = result.rows[0];
  if (
    typeof row !== 'object' ||
    !row ||
    Array.isArray(row) ||
    Reflect.ownKeys(row).length !== 1
  )
    return undefined;
  return Object.getOwnPropertyDescriptor(row, key)?.value;
}

function tag(result: Result | null, command: string) {
  return (
    result?.command === command &&
    Array.isArray(result.rows) &&
    result.rows.length === 0
  );
}

function release(session: Session, disposition: Disposition) {
  try {
    const ack: unknown = session.dispose(disposition);
    if (ack === true) return true;
    void Promise.resolve(ack).catch(() => undefined);
  } catch {
    // Never attempt a second release after a driver error.
  }
  return false;
}

/** Only trusted exclusive scheduler sessions, without driver/pool replay.
 * A provisional row, a prior attempt or a lost COMMIT is not send authority. */
export function createJumiaCreateCommitStore(acquire: AcquireCreateSession) {
  async function execute(
    statement: string,
    values: unknown[],
    signal: AbortSignal,
    accepts: (value: unknown) => boolean,
    until = Number.POSITIVE_INFINITY
  ): Promise<unknown> {
    if (signal.aborted) return null;
    const cancelled = Promise.withResolvers<null>();
    const cancel = () => cancelled.resolve(null);
    signal.addEventListener('abort', cancel, { once: true });
    let owned: Session | null = null;
    let disposition: Disposition = 'discard';
    let released = false;
    let receipt: unknown;
    try {
      if (Date.now() >= until) return null;
      const pending = acquire(signal).then((session) => {
        if (session && signal.aborted) {
          release(session, 'discard');
          return null;
        }
        owned = session;
        return session;
      });
      const session = await Promise.race([pending, cancelled.promise]);
      if (signal.aborted || session?.getTransactionStatus() !== 'I')
        return null;
      async function query(text: string, state: 'I' | 'T', args?: unknown[]) {
        if (!session || signal.aborted) return null;
        const result = await Promise.race([
          args ? session.query(text, args) : session.query(text),
          cancelled.promise,
        ]);
        return !signal.aborted && session.getTransactionStatus() === state
          ? result
          : null;
      }
      if (
        !tag(await query(BEGIN, 'T'), 'BEGIN') ||
        !tag(await query("SET LOCAL synchronous_commit = 'on'", 'T'), 'SET') ||
        scalar(await query('SHOW fsync', 'T'), 'SHOW', 'fsync') !== 'on' ||
        Date.now() >= until
      )
        return null;
      receipt = scalar(
        await query(statement, 'T', values),
        'SELECT',
        'receipt'
      );
      if (receipt === null) {
        if (tag(await query('ROLLBACK', 'I'), 'ROLLBACK'))
          disposition = 'reuse';
        return null;
      }
      if (
        !accepts(receipt) ||
        Date.now() >= until ||
        !tag(await query('COMMIT', 'I'), 'COMMIT')
      )
        return null;
      disposition = 'reuse';
    } catch {
      return null;
    } finally {
      signal.removeEventListener('abort', cancel);
      if (owned) released = release(owned, disposition);
    }
    return released && !signal.aborted && Date.now() < until ? receipt : null;
  }

  return {
    async commit(input: JumiaCreateCommitFrame, signal: AbortSignal) {
      try {
        const serialized = JSON.stringify(input);
        const frame: JumiaCreateCommitFrame = JSON.parse(serialized);
        if (
          !isDeepStrictEqual(frame, input) ||
          !Number.isSafeInteger(frame.dispatchBefore)
        )
          return null;
        const ack = await execute(
          ADMIT,
          [serialized],
          signal,
          (value) => isDeepStrictEqual(value, { status: 'provisional', frame }),
          frame.dispatchBefore
        );
        return ack ? { status: 'committed' as const, frame } : null;
      } catch {
        return null;
      }
    },
    record(frame: JumiaCreateCommitFrame, feedId: string, signal: AbortSignal) {
      // A conflict returns false *and* freezes settlement. Commit the hold.
      return execute(
        'SELECT jumia_create_private.record_create_receipt($1::jsonb,$2::uuid) AS receipt',
        [JSON.stringify(frame), feedId],
        signal,
        (value) => typeof value === 'boolean'
      );
    },
    async finalize(
      ...[
        batchId,
        proofId,
        packs,
        signal,
        acceptsProvisional,
      ]: Parameters<JumiaCreateFinalize>
    ) {
      const frames = await execute(
        'SELECT jumia_create_private.finalize_create_groups($1::uuid,$2::uuid,$3::jsonb) AS receipt',
        [batchId, proofId, JSON.stringify(packs)],
        signal,
        (value) =>
          Array.isArray(value) &&
          value.length === packs.length &&
          value.length > 0 &&
          // SQL may derive a newer authority from the same batch and proof.
          // On mismatch execute discards the open transaction without COMMIT.
          acceptsProvisional(value) === true
      );
      return frames ? { status: 'committed' as const, frames } : null;
    },
    // Loading may renew the lease, clear an expired read and increment the
    // generation. Reject mismatched provisional work before committing it.
    load(
      attemptId: string,
      signal: AbortSignal,
      acceptsProvisional: (value: unknown) => boolean
    ) {
      return execute(
        'SELECT jumia_create_private.load_create_settlement($1::uuid) AS receipt',
        [attemptId],
        signal,
        (value) =>
          typeof value === 'object' &&
          value !== null &&
          'attemptId' in value &&
          value.attemptId === attemptId &&
          acceptsProvisional(value) === true
      );
    },
    reserve(
      work: JumiaCreateSettlementWork,
      read: JumiaCreateSettlementRead,
      signal: AbortSignal
    ) {
      const previous = work.checkpoint;
      if (previous.stage === 'finished') return Promise.resolve(null);
      return execute(
        'SELECT jumia_create_private.reserve_create_settlement_read($1::jsonb,$2::jsonb) AS receipt',
        [JSON.stringify(work), JSON.stringify(read)],
        signal,
        (value) =>
          typeof value === 'object' &&
          value !== null &&
          'readUntil' in value &&
          typeof value.readUntil === 'number' &&
          Number.isSafeInteger(value.readUntil) &&
          value.readUntil > Date.now() &&
          value.readUntil <= work.expiresAt &&
          isDeepStrictEqual(value, {
            work: {
              ...work,
              checkpoint: {
                ...work.checkpoint,
                spent: previous.spent + 1,
                revision: work.checkpoint.revision + 1,
              },
            },
            read,
            readUntil: value.readUntil,
          }),
        work.expiresAt
      );
    },
    async save(
      work: JumiaCreateSettlementWork,
      next: JumiaCreateCheckpoint,
      signal: AbortSignal,
      evidence?: JumiaCreateSettlementEvidence
    ) {
      const expected = {
        attemptId: work.attemptId,
        feedId: work.feedId,
        generation: work.generation,
        revision: next.revision,
      };
      const ack = await execute(
        'SELECT jumia_create_private.complete_create_settlement_read($1::jsonb,$2::jsonb,$3::jsonb) AS receipt',
        [
          JSON.stringify(work),
          JSON.stringify(next),
          evidence === undefined ? null : JSON.stringify(evidence),
        ],
        signal,
        (value) => isDeepStrictEqual(value, expected),
        work.expiresAt
      );
      return ack ? expected : null;
    },
  };
}
