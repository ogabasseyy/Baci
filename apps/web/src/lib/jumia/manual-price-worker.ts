import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { canonicalCreateProviderId } from '@/schemas/jumia/create-settlement-work';
import type { matchesCanonicalManualUpdateReadback } from './canonical-manual-update-readback';
import { withinJumiaCreateDeadline } from './jumia-create-product-transport-deadline';
import {
  exactManualPrice,
  isFreshManualRead,
  isSuccessfulManualPriceReceipt,
  type ManualCatalogRead,
} from './manual-price-evidence';

export type ManualPriceFrame = Readonly<
  Parameters<typeof matchesCanonicalManualUpdateReadback>[0] & {
    requestId: string;
    operation: 'price';
    environment: 'production' | 'staging';
    value: number;
    sourceDigest: string;
    authorizationId: string;
    grantRevision: string;
  }
>;
type Attempt = Readonly<{ frame: ManualPriceFrame; attemptId: string }>;
type Claim = Attempt & Readonly<{ kind: 'committed'; dispatchBefore: number }>;
type Held = Attempt & Readonly<{ feedId: string | null }>;
type Wire = Readonly<{
  id: string;
  sellerSku: string;
  price: { currency: string; value: number };
  businessClients: readonly [
    { businessClientCode: string; price: { currency: 'NGN'; value: number } },
  ];
}>;

type Ports = Readonly<{
  loadQueued: (
    id: string,
    signal: AbortSignal
  ) => Promise<ManualPriceFrame | null>;
  // The trusted observation adapter must bind the query to the frame, require
  // full bounded HTTP 200/EOF, and reject duplicate names/error envelopes.
  readCatalog: (
    f: ManualPriceFrame,
    signal: AbortSignal
  ) => Promise<ManualCatalogRead | null>;
  // Independent authorization for this exact destination and wire shape.
  // Approval alone is not sufficient. No implementation is installed.
  proveScope: (
    f: ManualPriceFrame,
    wire: Wire,
    signal: AbortSignal
  ) => Promise<{ proof: 'target-only-price'; validUntil: number } | null>;
  // SQL returns held/stale before an attempt, or a provisional grant. The
  // adapter may promote provisional only after unambiguous COMMIT. A lost
  // response/commit must be returned as null, never as a retryable result.
  claim: (
    f: ManualPriceFrame,
    observedAt: number,
    deadline: number,
    signal: AbortSignal
  ) => Promise<Claim | { kind: 'held' | 'stale' } | null>;
  // Grant only an acknowledged backend commit, with no driver or HTTP
  // retries (including 401), no redirect, and a physical before-send fence.
  postOnce: (
    wire: Wire,
    permit: Claim,
    signal: AbortSignal
  ) => Promise<{ feedId: string } | null>;
  recordReceipt: (
    a: Attempt,
    id: string,
    signal: AbortSignal
  ) => Promise<boolean>;
  readFeed: (a: Attempt, id: string, signal: AbortSignal) => Promise<unknown>;
  // Await the exact protected compare-and-set of both pieces of evidence.
  // No production reconciliation adapter, issuer or recurring pass exists.
  finish: (
    a: Held,
    feed: unknown,
    read: ManualCatalogRead,
    signal: AbortSignal
  ) => Promise<boolean>;
}>;

function validFrame(frame: ManualPriceFrame, requestId: string) {
  return (
    frame.requestId === requestId &&
    frame.operation === 'price' &&
    canonicalCreateProviderId.safeParse(frame.authorizationId).success &&
    /^[1-9][0-9]{0,18}$/.test(frame.grantRevision) &&
    /^[0-9a-f]{64}$/.test(frame.sourceDigest) &&
    (frame.environment === 'production' || frame.environment === 'staging') &&
    frame.value > 0 &&
    frame.value <= 99_999_999.99 &&
    Math.round(frame.value * 100) / 100 === frame.value
  );
}

// Match R4's shared per-second quota handoff: the 15s runtime/evidence
// window is not permission to bank a POST slot and dispatch later.
const COMMIT_ACK_MS = 250;

/** Source-only worker. Synthetic ports exercise this composition; no provider,
 * SQL session, credential, scope-proof issuer or scheduled caller uses it. */
export function makeDormantJumiaManualPriceWorker(ports: Ports) {
  return {
    async dispatch(
      id: string,
      parent: AbortSignal
    ): Promise<'held' | 'submitted' | 'outcome-unknown'> {
      const deadline = Date.now() + 15_000;
      const signal = AbortSignal.any([parent, AbortSignal.timeout(15_000)]);
      const timely = () => !signal.aborted && Date.now() < deadline;
      let attemptMayExist = false;
      try {
        for (let step = 0; step < 2 && timely(); step++) {
          const f = await ports.loadQueued(id, signal);
          if (!f || !timely() || !validFrame(f, id)) return 'held';
          const readStarted = Date.now();
          const read = await ports.readCatalog(f, signal);
          const observed = read && exactManualPrice(f, read);
          if (!read || read.observedAt < readStarted || !observed || !timely())
            return 'held';
          const wire: Wire = {
            id: f.productId,
            sellerSku: f.sellerSku,
            price: observed.globalPrice,
            businessClients: [
              {
                businessClientCode: f.businessClientCode,
                price: { currency: 'NGN', value: f.value },
              },
            ],
          };
          const scope = await ports.proveScope(f, wire, signal);
          if (
            scope?.proof !== 'target-only-price' ||
            !Number.isFinite(scope.validUntil) ||
            !timely() ||
            !isFreshManualRead(read)
          )
            return 'held';
          const allowedUntil = Math.min(
            deadline,
            read.observedAt + 15_000,
            scope.validUntil,
            Date.now() + COMMIT_ACK_MS
          );
          if (Date.now() >= allowedUntil) return 'held';
          attemptMayExist = true;
          const grant = await withinJumiaCreateDeadline(
            signal,
            allowedUntil,
            Date.now,
            (bounded) => ports.claim(f, read.observedAt, allowedUntil, bounded)
          );
          if (grant?.kind === 'held' || grant?.kind === 'stale') {
            attemptMayExist = false;
            if (grant.kind === 'stale') continue;
            return 'held';
          }
          if (
            grant?.kind !== 'committed' ||
            !isDeepStrictEqual(grant.frame, f) ||
            !canonicalCreateProviderId.safeParse(grant.attemptId).success ||
            !Number.isFinite(grant.dispatchBefore) ||
            grant.dispatchBefore > allowedUntil ||
            !timely() ||
            Date.now() >= grant.dispatchBefore
          )
            return 'outcome-unknown';
          const reply = await ports.postOnce(wire, grant, signal);
          if (
            !timely() ||
            !reply ||
            !canonicalCreateProviderId.safeParse(reply.feedId).success ||
            reply.feedId === grant.attemptId
          )
            return 'outcome-unknown';
          return (await ports.recordReceipt(grant, reply.feedId, signal)) ===
            true
            ? 'submitted'
            : 'outcome-unknown';
        }
      } catch {
        return attemptMayExist ? 'outcome-unknown' : 'held';
      }
      return 'held';
    },
    async reconcile(
      attempt: Held,
      parent: AbortSignal
    ): Promise<'held' | 'confirmed'> {
      const signal = AbortSignal.any([parent, AbortSignal.timeout(15_000)]);
      const { frame, feedId, attemptId } = attempt;
      if (
        signal.aborted ||
        !validFrame(frame, frame.requestId) ||
        !feedId ||
        !canonicalCreateProviderId.safeParse(feedId).success ||
        !canonicalCreateProviderId.safeParse(attemptId).success ||
        feedId === attemptId
      )
        return 'held';
      try {
        const feed = await ports.readFeed(attempt, feedId, signal);
        if (
          signal.aborted ||
          !isSuccessfulManualPriceReceipt(feedId, frame, feed)
        )
          return 'held';
        const readStarted = Date.now();
        const read = await ports.readCatalog(frame, signal);
        if (
          signal.aborted ||
          !read ||
          read.observedAt < readStarted ||
          exactManualPrice(frame, read)?.localValue !== frame.value
        )
          return 'held';
        return (await ports.finish(attempt, feed, read, signal)) === true
          ? 'confirmed'
          : 'held';
      } catch {
        return 'held';
      }
    },
  };
}
