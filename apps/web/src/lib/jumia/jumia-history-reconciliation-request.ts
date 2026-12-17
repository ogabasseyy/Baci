import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { createSettlementWorkSchema } from '@/schemas/jumia/create-settlement-work';
import {
  type AcquireCreateSession,
  createJumiaCreateCommitStore,
} from './jumia-create-commit-store';
import { makeJumiaCreateObserver } from './jumia-create-observer';
import type { JumiaHistoryCAS } from './jumia-history-pass-store';

type Request = Readonly<{
  actorId: string;
  merchantId: string;
  batchId: string;
  refreshId: string;
  maxProviderGets: 8;
}>;
type ExactReceipt = Readonly<{ attemptId: string; feedId: string }>;
type Receipt = Readonly<{
  batchId: string;
  refreshId: string;
  status: 'requested';
}>;

export type JumiaHistoryReconciliationRecord = Readonly<{
  revision: string;
  intent: Request;
  target: ExactReceipt;
  remaining: number;
  expiresAt: number;
  leaseUntil: number | null;
  state: 'requested' | 'stopped';
}>;

type Infrastructure = Readonly<{
  store: JumiaHistoryCAS<JumiaHistoryReconciliationRecord>;
  /** Exact protected receipt for a currently authorized actor/batch; when
   * expected is supplied this lookup must not switch to a sibling receipt. */
  receipt(
    intent: Request,
    expected: ExactReceipt | null,
    signal: AbortSignal
  ): Promise<ExactReceipt | null>;
  acquireR4: AcquireCreateSession;
  credential: Parameters<typeof makeJumiaCreateObserver>[1];
}>;

const REQUEST_MS = 120_000;
const LEASE_MS = 32_000;
const keyFor = ({ merchantId, batchId, refreshId }: Request) =>
  `jumia/create-reconciliation/${merchantId}/${batchId}/${refreshId}`;

/** Prepared private request gate. One durable debit precedes each bounded R4
 * step, whether its provider read, acknowledgment, or local worker is lost. */
export function createJumiaHistoryReconciliationRequest(infra: Infrastructure) {
  const protectedStore = createJumiaCreateCommitStore(infra.acquireR4);
  const observe = makeJumiaCreateObserver(infra.acquireR4, infra.credential);

  function exact(work: unknown, intent: Request, target: ExactReceipt) {
    const parsed = createSettlementWorkSchema.safeParse(work);
    if (!parsed.success) return null;
    const { data } = parsed;
    return data.attemptId === target.attemptId &&
      data.feedId === target.feedId &&
      data.scope.merchantId === intent.merchantId &&
      data.batchId === intent.batchId
      ? data
      : null;
  }

  return {
    async request(
      intent: Request,
      signal: AbortSignal
    ): Promise<Receipt | null> {
      if (signal.aborted || intent.maxProviderGets !== 8) return null;
      const key = keyFor(intent);
      const existing = await infra.store.load(key, signal);
      if (
        existing &&
        (!isDeepStrictEqual(existing.intent, intent) ||
          existing.expiresAt <= Date.now())
      )
        return null;
      const target = await infra.receipt(
        intent,
        existing?.target ?? null,
        signal
      );
      if (
        !target ||
        signal.aborted ||
        (existing && !isDeepStrictEqual(existing.target, target))
      )
        return null;
      if (!existing) {
        const work = exact(
          await protectedStore.load(target.attemptId, signal),
          intent,
          target
        );
        if (
          !work ||
          work.checkpoint.stage === 'finished' ||
          work.expiresAt <= Date.now() ||
          signal.aborted
        )
          return null;
        const pending: JumiaHistoryReconciliationRecord = {
          revision: crypto.randomUUID(),
          intent,
          target,
          remaining: 8,
          expiresAt: Math.min(Date.now() + REQUEST_MS, work.expiresAt),
          leaseUntil: null,
          state: 'requested',
        };
        if (
          !(await infra.store.replace(key, null, pending, signal)) ||
          signal.aborted
        )
          return null;
      }
      return {
        batchId: intent.batchId,
        refreshId: intent.refreshId,
        status: 'requested',
      };
    },

    async step(
      intent: Request,
      signal: AbortSignal
    ): Promise<'held' | 'progressed' | 'finished'> {
      if (signal.aborted) return 'held';
      const key = keyFor(intent);
      const row = await infra.store.load(key, signal);
      const now = Date.now();
      if (
        !row ||
        !isDeepStrictEqual(row.intent, intent) ||
        row.state !== 'requested' ||
        row.remaining < 1 ||
        row.remaining > 8 ||
        row.expiresAt <= now ||
        (row.leaseUntil ?? 0) > now
      )
        return 'held';
      const target = await infra.receipt(intent, row.target, signal);
      if (
        !target ||
        !isDeepStrictEqual(target, row.target) ||
        signal.aborted ||
        row.expiresAt <= Date.now()
      )
        return 'held';
      const leased = {
        ...row,
        revision: crypto.randomUUID(),
        remaining: row.remaining - 1,
        leaseUntil: Math.min(Date.now() + LEASE_MS, row.expiresAt),
      };
      if (
        !(await infra.store.replace(key, row.revision, leased, signal)) ||
        signal.aborted
      )
        return 'held';
      const bounded = AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.max(1, leased.leaseUntil - Date.now())),
      ]);
      const result = await observe(target.attemptId, bounded, {
        merchantId: intent.merchantId,
        batchId: intent.batchId,
        feedId: target.feedId,
      });
      if (bounded.aborted) return 'held';
      const next: JumiaHistoryReconciliationRecord = {
        ...leased,
        revision: crypto.randomUUID(),
        leaseUntil: null,
        state:
          result === 'progressed' && leased.remaining > 0
            ? 'requested'
            : 'stopped',
      };
      return (await infra.store.replace(key, leased.revision, next, bounded))
        ? result
        : 'held';
    },
  };
}
