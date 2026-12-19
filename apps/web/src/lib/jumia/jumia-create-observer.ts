import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import {
  canonicalCreateProviderId,
  createSettlementWorkSchema,
} from '@/schemas/jumia/create-settlement-work';
import { isJumiaCreateBearer } from './jumia-create-bearer';
import {
  type AcquireCreateSession,
  createJumiaCreateCommitStore,
} from './jumia-create-commit-store';
import { makeJumiaCreateReadOnce } from './jumia-create-read-once';
import {
  type JumiaCreateSettlementPorts,
  type JumiaCreateSettlementWork,
  reconcileJumiaCreateStep,
} from './jumia-create-settlement';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';

type Credential = Parameters<typeof makeJumiaCreateReadOnce>[2];
const QUOTA_HANDOFF_MS = 250;

async function readCredentialUntilAbort(
  read: () => Promise<Credential | null>,
  signal: AbortSignal
) {
  if (signal.aborted) return null;
  const aborted = Promise.withResolvers<null>();
  const cancel = () => aborted.resolve(null);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (signal.aborted) return null;
    return await Promise.race([read(), aborted.promise]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/** Unmounted scheduler boundary. Only storage may supply an original feed,
 * destination or cursor. No caller-supplied evidence, refresh or POST path. */
export function makeJumiaCreateObserver(
  acquire: AcquireCreateSession,
  getCredential: (
    scope: JumiaCreateSettlementWork['scope'],
    signal: AbortSignal
  ) => Promise<Credential | null>
) {
  const store = createJumiaCreateCommitStore(acquire);
  return async (
    attemptId: string,
    signal: AbortSignal,
    expected?: Readonly<{
      merchantId: string;
      scope?: JumiaCreateSettlementWork['scope'];
      batchId: string;
      feedId: string;
      leaseDeadline: number;
    }>
  ) => {
    if (
      !canonicalCreateProviderId.safeParse(attemptId).success ||
      (expected && !Number.isSafeInteger(expected.leaseDeadline))
    )
      return 'held' as const;
    const now = createJumiaDeadlineClock();
    const leaseDeadline = expected?.leaseDeadline ?? Number.POSITIVE_INFINITY;
    const leaseOpen = () => !signal.aborted && now() < leaseDeadline;
    function exact(raw: unknown) {
      const parsed = createSettlementWorkSchema.safeParse(raw);
      if (!parsed.success) return null;
      const work = parsed.data;
      if (
        work.attemptId !== attemptId ||
        (expected &&
          (work.scope.merchantId !== expected.merchantId ||
            work.batchId !== expected.batchId ||
            work.feedId !== expected.feedId ||
            (expected.scope !== undefined &&
              !isDeepStrictEqual(work.scope, expected.scope))))
      )
        return null;
      return leaseOpen() && now() < work.expiresAt ? work : null;
    }
    let read: JumiaCreateSettlementPorts['readOnce'] | undefined;
    return await reconcileJumiaCreateStep(
      {
        async load(bounded) {
          if (!leaseOpen()) return null;
          const raw = await store.load(
            attemptId,
            bounded,
            (value) => exact(value) !== null
          );
          return exact(raw);
        },
        async reserveRead(work, request, bounded) {
          if (!leaseOpen()) return null;
          const current = await readCredentialUntilAbort(
            () => getCredential(work.scope, bounded),
            bounded
          );
          if (!current || !leaseOpen() || bounded.aborted) return null;
          const credential = structuredClone(current);
          if (
            !isDeepStrictEqual(credential.scope, work.scope) ||
            !isDeepStrictEqual(credential.activeBusinessClientCodes, [
              work.scope.businessClientCode,
            ]) ||
            !isJumiaCreateBearer(credential.accessToken) ||
            !Number.isSafeInteger(credential.expiresAt) ||
            now() >= credential.expiresAt
          )
            return null;
          const handoffUntil = now() + QUOTA_HANDOFF_MS;
          const ack = await store.reserve(work, request, bounded);
          if (
            !ack ||
            typeof ack !== 'object' ||
            !('readUntil' in ack) ||
            typeof ack.readUntil !== 'number' ||
            !('work' in ack) ||
            bounded.aborted
          )
            return null;
          // Bound when quota may be used to start a GET, separately from
          // how long that GET may take to produce complete evidence.
          const until = Math.min(
            handoffUntil,
            ack.readUntil,
            credential.expiresAt,
            leaseDeadline
          );
          const mayStart = () => !bounded.aborted && now() < until;
          // The store compares the entire reserved receipt before COMMIT. The
          // engine independently compares the exact next revision before consume.
          const frame = {
            work: ack.work as JumiaCreateSettlementWork,
            read: request,
          };
          const once = makeJumiaCreateReadOnce(
            frame,
            Math.min(ack.readUntil, leaseDeadline),
            credential,
            mayStart
          );
          let consumed = false;
          return {
            frame,
            consume: () => {
              if (consumed || !mayStart()) return false;
              consumed = true;
              read = once;
              return true;
            },
          };
        },
        readOnce(frame, bounded) {
          const once = read;
          read = undefined;
          if (!once) throw new Error('Missing settlement reservation');
          return once(frame, bounded);
        },
        save: (...args) =>
          leaseOpen() ? store.save(...args) : Promise.resolve(null),
      },
      signal
    );
  };
}
