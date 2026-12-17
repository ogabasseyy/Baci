import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import type { JumiaHistoryCatalogBinding } from './jumia-history-catalog-reader';
import type { JumiaHistoryLifecycleListing } from './jumia-history-lifecycle';
import {
  type JumiaHistoryObservationInput,
  type JumiaHistoryObservationProgress,
  type JumiaHistoryPageReader,
  stepJumiaHistoryObservation,
} from './jumia-history-observation';

export type JumiaHistoryRefreshScope = Readonly<{
  merchantId: string;
  batchId: string;
  refreshId: string;
  cursor: string | null;
}>;

type Ticket = Readonly<{
  scope: JumiaHistoryRefreshScope;
  itemId: string;
  leaseId: string;
  leaseExpiresAt: number;
  authority: JumiaHistoryCatalogBinding;
  knownCreatedProduct: boolean;
  total: number;
  checked: number;
  failed: number;
  progress: JumiaHistoryObservationInput['resume'] | null;
}>;

type Checkpoint =
  | { kind: 'incomplete'; progress: JumiaHistoryObservationProgress }
  | {
      kind: 'observed';
      checkedAt: string;
      savedUnverified: JumiaHistoryLifecycleListing;
    }
  | { kind: 'inconclusive' };

export type JumiaHistoryRefreshPorts = Readonly<{
  /** Claim one exclusive lease from immutable, server-owned pass membership.
   * Reject stale cursors, changed credentials, finished passes and overlaps. */
  claim(
    scope: JumiaHistoryRefreshScope,
    signal: AbortSignal
  ): Promise<Ticket | null>;
  makeReadPage(authority: JumiaHistoryCatalogBinding): JumiaHistoryPageReader;
  /** Recheck tenant/pass/cursor/lease/authority and atomically persist only
   * the observation checkpoint. `false` means committed completion; null
   * means no acknowledged commit. This port cannot settle protected attempts. */
  commit(
    ticket: Ticket,
    checkpoint: Checkpoint,
    signal: AbortSignal
  ): Promise<string | false | null>;
}>;

const MAX_STEP_MS = 10_000;
const COMMIT_MARGIN_MS = 1_000;
const uuid = z.uuid();

/** One explicit request may observe at most one fixed member and ten GETs.
 * Checkpoints are server-owned. No caller-supplied provider cursor enters this
 * operation, and a saved checkpoint never becomes a fresh response. */
export async function runJumiaHistoryRefreshStep(
  scope: JumiaHistoryRefreshScope,
  ports: JumiaHistoryRefreshPorts,
  parentSignal: AbortSignal
) {
  const deadline = Date.now() + MAX_STEP_MS;
  const now = createJumiaDeadlineClock();
  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(MAX_STEP_MS),
  ]);
  if (signal.aborted) return null;
  const interrupted = Promise.withResolvers<null>();
  function abort() {
    interrupted.resolve(null);
  }
  signal.addEventListener('abort', abort, { once: true });
  try {
    const ticket = await Promise.race([
      ports.claim(scope, signal),
      interrupted.promise,
    ]);
    if (
      !ticket ||
      signal.aborted ||
      Date.now() >= deadline ||
      !isDeepStrictEqual(ticket.scope, scope) ||
      ticket.authority.merchantId !== scope.merchantId ||
      !uuid.safeParse(ticket.itemId).success ||
      !uuid.safeParse(ticket.leaseId).success ||
      !Number.isSafeInteger(ticket.leaseExpiresAt) ||
      Date.now() >= ticket.leaseExpiresAt ||
      ![ticket.total, ticket.checked, ticket.failed].every(
        Number.isSafeInteger
      ) ||
      ticket.total < 1 ||
      ticket.total > 2_000 ||
      ticket.checked < 0 ||
      ticket.failed < 0 ||
      ticket.checked + ticket.failed >= ticket.total ||
      (scope.cursor === null &&
        (ticket.checked + ticket.failed !== 0 || ticket.progress !== null))
    )
      return null;
    const observed = await stepJumiaHistoryObservation({
      expected: ticket.authority.scope,
      knownCreatedProduct: ticket.knownCreatedProduct,
      resume: ticket.progress ?? undefined,
      readPage: ports.makeReadPage(ticket.authority),
      deadline: Math.min(deadline - COMMIT_MARGIN_MS, ticket.leaseExpiresAt),
      signal,
    });
    if (
      signal.aborted ||
      Date.now() >= Math.min(deadline, ticket.leaseExpiresAt)
    )
      return null;
    const fresh = observed.evidence === 'Fresh exact listing' ? observed : null;
    const checkedAt = new Date(Date.now()).toISOString();
    const checkpoint: Checkpoint =
      observed.kind === 'incomplete'
        ? { kind: 'incomplete', progress: observed.progress }
        : fresh
          ? { kind: 'observed', checkedAt, savedUnverified: fresh.listing }
          : { kind: 'inconclusive' };
    const checked = ticket.checked + (checkpoint.kind === 'observed' ? 1 : 0);
    const failed = ticket.failed + (checkpoint.kind === 'inconclusive' ? 1 : 0);
    const complete = checked + failed === ticket.total;
    const saved = await Promise.race([
      ports.commit(ticket, checkpoint, signal),
      interrupted.promise,
    ]);
    if (
      saved === null ||
      signal.aborted ||
      now() >= Math.min(deadline, ticket.leaseExpiresAt) ||
      (complete
        ? saved !== false
        : !uuid.safeParse(saved).success || saved === scope.cursor)
    )
      return null;
    return {
      batchId: scope.batchId,
      refreshId: scope.refreshId,
      checked,
      failed,
      total: ticket.total,
      complete,
      nextCursor: saved === false ? null : saved,
      ...(fresh && {
        fresh: {
          itemId: ticket.itemId,
          checkedAt,
          listing: fresh.listing,
          live: fresh.live,
        },
      }),
    };
  } catch {
    return null;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
