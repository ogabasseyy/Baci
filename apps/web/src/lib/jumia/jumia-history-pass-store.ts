import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { JumiaHistoryLifecycleScopeSchema } from '@/schemas/jumia/history-lifecycle';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  type JumiaHistoryCatalogBinding,
  type JumiaHistoryCatalogPorts,
  makeJumiaHistoryCatalogReader,
} from './jumia-history-catalog-reader';
import type {
  JumiaHistoryRefreshPorts,
  JumiaHistoryRefreshScope,
} from './jumia-history-refresh-step';

/** A private, durable, namespaced CAS backend. No fallback to process memory.
 * Returning true promises the exact revision was committed. Unknown commits
 * must return false: a response or wire read can't rely on an uncertain ack. */
export type JumiaHistoryCAS<T> = Readonly<{
  load(key: string, signal: AbortSignal): Promise<T | null>;
  replace(
    key: string,
    previousRevision: string | null,
    value: T,
    signal: AbortSignal
  ): Promise<boolean>;
}>;

export type AuthorizedJumiaHistoryScope = JumiaHistoryRefreshScope &
  Readonly<{ actorId: string }>;
type Member = Readonly<{
  itemId: string;
  authority: JumiaHistoryCatalogBinding;
  knownCreatedProduct: boolean;
}>;
type Checkpoint = Parameters<JumiaHistoryRefreshPorts['commit']>[1];
type SavedCheckpoint = Exclude<Checkpoint, { kind: 'incomplete' }>;

export type JumiaHistoryPassRecord = Readonly<{
  revision: string;
  identity: Readonly<Omit<AuthorizedJumiaHistoryScope, 'cursor'>>;
  members: readonly Member[];
  outcomes: readonly SavedCheckpoint[];
  resume: Extract<Checkpoint, { kind: 'incomplete' }>['progress'] | null;
  cursor: string | null;
  lease: Readonly<{ id: string; expiresAt: number }> | null;
  expiresAt: number;
}>;

type Infrastructure = Readonly<{
  store: JumiaHistoryCAS<JumiaHistoryPassRecord>;
  /** Only exact DB-projected members of this authorized batch. The provider
   * binding must come from the exact live connection, not the request body. */
  membership(
    scope: AuthorizedJumiaHistoryScope,
    signal: AbortSignal
  ): Promise<readonly Member[] | null>;
  catalog: JumiaHistoryCatalogPorts;
}>;

const MAX_MEMBERS = 2_000;
const PASS_MS = 10 * 60_000;
const LEASE_MS = 12_000;
const uuid = z.uuid();

function fixedMembers(
  data: readonly Member[] | null,
  merchantId: string
): readonly Member[] | null {
  if (!Array.isArray(data) || data.length < 1 || data.length > MAX_MEMBERS)
    return null;
  const members = new Set<string>();
  for (const member of data) {
    if (
      !member ||
      !uuid.safeParse(member.itemId).success ||
      members.has(member.itemId) ||
      member.authority?.merchantId !== merchantId ||
      typeof member.knownCreatedProduct !== 'boolean' ||
      !JumiaHistoryLifecycleScopeSchema.safeParse(member.authority.scope)
        .success
    )
      return null;
    members.add(member.itemId);
  }
  return structuredClone(data);
}

/** Concrete scoped lease/advance algorithm over private persistence. Cursor
 * values are independent of provider pagination; the same member stays fixed
 * until its contiguous catalog checkpoint resolves. */
export function createJumiaHistoryPassStore(infra: Infrastructure) {
  function bind(
    authorized: AuthorizedJumiaHistoryScope
  ): JumiaHistoryRefreshPorts {
    const { actorId, merchantId, batchId, refreshId, cursor } = authorized;
    const identity = Object.freeze({ actorId, merchantId, batchId, refreshId });
    const scope = Object.freeze({ merchantId, batchId, refreshId, cursor });
    const key = passKey(identity);
    const current = (
      row: JumiaHistoryPassRecord | null
    ): row is JumiaHistoryPassRecord =>
      row !== null &&
      isDeepStrictEqual(row.identity, identity) &&
      row.expiresAt > Date.now() &&
      row.cursor === cursor &&
      row.outcomes.length < row.members.length;

    return {
      async claim(requested, signal) {
        if (signal.aborted || !isDeepStrictEqual(requested, scope)) return null;
        const now = createJumiaDeadlineClock();
        const prior = await infra.store.load(key, signal);
        if (signal.aborted) return null;
        let row = prior;
        if (row === null) {
          if (cursor !== null) return null;
          const members = fixedMembers(
            await infra.membership(authorized, signal),
            merchantId
          );
          if (!members || signal.aborted) return null;
          row = {
            identity,
            revision: crypto.randomUUID(),
            members,
            outcomes: [],
            resume: null,
            cursor: null,
            lease: null,
            expiresAt: Date.now() + PASS_MS,
          };
        }
        if (!current(row) || (row.lease && row.lease.expiresAt > Date.now()))
          return null;
        const lease = {
          id: crypto.randomUUID(),
          expiresAt: Math.min(Date.now() + LEASE_MS, row.expiresAt),
        };
        const locked = { ...row, revision: crypto.randomUUID(), lease };
        if (
          !(await infra.store.replace(
            key,
            prior?.revision ?? null,
            locked,
            signal
          )) ||
          signal.aborted ||
          now() >= lease.expiresAt
        )
          return null;
        const member = locked.members[locked.outcomes.length];
        const checked = locked.outcomes.filter(
          (result) => result.kind === 'observed'
        ).length;
        return {
          scope,
          ...member,
          leaseId: lease.id,
          leaseExpiresAt: lease.expiresAt,
          total: locked.members.length,
          checked,
          failed: locked.outcomes.length - checked,
          progress: locked.resume
            ? {
                expectedCursor: locked.resume.cursor,
                savedProgress: locked.resume,
              }
            : null,
        };
      },
      makeReadPage(authority) {
        return makeJumiaHistoryCatalogReader(authority, infra.catalog);
      },
      async commit(ticket, checkpoint, signal) {
        if (signal.aborted || !isDeepStrictEqual(ticket.scope, scope))
          return null;
        const row = await infra.store.load(key, signal);
        if (
          signal.aborted ||
          !current(row) ||
          row.lease?.id !== ticket.leaseId ||
          row.lease.expiresAt !== ticket.leaseExpiresAt ||
          row.lease.expiresAt <= Date.now()
        )
          return null;
        const member = row.members[row.outcomes.length];
        if (
          member.itemId !== ticket.itemId ||
          !isDeepStrictEqual(member.authority, ticket.authority)
        )
          return null;
        const outcomes =
          checkpoint.kind === 'incomplete'
            ? row.outcomes
            : [...row.outcomes, checkpoint];
        const nextCursor =
          outcomes.length === row.members.length ? null : crypto.randomUUID();
        const next = {
          ...row,
          revision: crypto.randomUUID(),
          lease: null,
          cursor: nextCursor,
          outcomes,
          resume: checkpoint.kind === 'incomplete' ? checkpoint.progress : null,
        };
        return (await infra.store.replace(key, row.revision, next, signal)) &&
          !signal.aborted
          ? (nextCursor ?? false)
          : null;
      },
    };
  }

  return Object.assign(bind, {
    /** Read only after fresh actor/tenant/batch authorization. A pass handle
     * identifies a checkpoint; it confers no authority or freshness. */
    async readSaved(
      identity: Omit<AuthorizedJumiaHistoryScope, 'cursor'>,
      itemIds: readonly string[],
      signal: AbortSignal
    ) {
      if (signal.aborted || itemIds.length > 50) return [];
      const row = await infra.store.load(passKey(identity), signal);
      if (signal.aborted || !row || !isDeepStrictEqual(row.identity, identity))
        return [];
      const included = new Set(itemIds);
      return row.outcomes.flatMap((outcome, index) => {
        const itemId = row.members[index]?.itemId;
        return itemId && included.has(itemId) && outcome.kind === 'observed'
          ? [
              {
                itemId,
                checkedAt: outcome.checkedAt,
                listing: outcome.savedUnverified,
              },
            ]
          : [];
      });
    },
  });
}

function passKey({
  merchantId,
  batchId,
  refreshId,
}: Omit<AuthorizedJumiaHistoryScope, 'cursor'>) {
  return `jumia/history-observation/${merchantId}/${batchId}/${refreshId}`;
}
