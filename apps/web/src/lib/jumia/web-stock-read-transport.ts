import 'server-only';
import { getJumiaBaseUrl } from './helpers';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightText,
} from './jumia-preflight-bounded-json';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import type { reconcileJumiaWebStockFeed } from './web-stock-feed-reconcile';
import { isStockWorkUuid, snapshotScope } from './web-stock-sync-send';

type Reconciler = Parameters<typeof reconcileJumiaWebStockFeed>[0];
type Ports = Pick<Reconciler, 'reserveStockFeedRead' | 'readStockFeedOnce'>;
type Work = Parameters<Ports['reserveStockFeedRead']>[0];
type Renewal = Readonly<
  Pick<
    Work,
    | 'state'
    | 'leaseId'
    | 'batchId'
    | 'attemptId'
    | 'feedId'
    | 'scope'
    | 'expiresAt'
  >
>;
type Credential = Readonly<
  Renewal & {
    accessToken: string;
    tokenExpiresAt: number;
  }
>;
type Store = Readonly<{
  /** Load only an already-current token against the exact live accepted
   * reconciliation lease, immutable feed and connection/grant revision. */
  loadCredential: (
    work: Work,
    signal: AbortSignal
  ) => Promise<Credential | null>;
}>;
type Prepared = {
  work: Work;
  signal: AbortSignal;
  url: string;
  token: string;
  renewalExpiresAt: number;
  dispatchOpen: () => boolean;
  quota: NonNullable<Awaited<ReturnType<typeof reserveJumiaRequestSlot>>>;
  armed: boolean;
};

const HELD = Object.freeze({ status: 0, hasContentRange: false, body: null });
const MAX_RENEWAL_MS = 5 * 60_000;
const RESPONSE_TIMEOUT_MS = 30_000;

function exactRenewal(expected: Renewal, actual: Renewal): boolean {
  return (
    actual.state === 'accepted' &&
    actual.leaseId === expected.leaseId &&
    actual.batchId === expected.batchId &&
    actual.attemptId === expected.attemptId &&
    actual.feedId === expected.feedId &&
    actual.expiresAt === expected.expiresAt &&
    Object.entries(expected.scope).every(
      ([key, value]) => actual.scope?.[key as keyof Renewal['scope']] === value
    )
  );
}

/** One accepted renewal per transport. No route entry, auth refresh, fallback
 * endpoint, retry, or settlement authority. */
export function createJumiaWebStockReadTransport(store: Store): Ports {
  const now = createJumiaDeadlineClock();
  let began = false;
  let prepared: Prepared | null = null;
  return {
    async reserveStockFeedRead(work, signal) {
      if (began || signal.aborted) return null;
      began = true;
      try {
        const { attemptId, batchId, expiresAt, feedId, leaseId, state } = work;
        const scope = snapshotScope(work.scope);
        const start = now();
        if (
          !scope ||
          state !== 'accepted' ||
          ![attemptId, batchId, feedId, leaseId].every(isStockWorkUuid) ||
          !Number.isSafeInteger(expiresAt) ||
          expiresAt <= start ||
          expiresAt - start > MAX_RENEWAL_MS
        )
          return null;

        const binding = {
          attemptId,
          batchId,
          expiresAt,
          feedId,
          leaseId,
          scope,
          state,
        };
        const url = `${getJumiaBaseUrl(scope.environment)}/feeds/${feedId}`;
        const credential = await store.loadCredential(work, signal);
        if (!credential || !exactRenewal(binding, credential)) return null;
        const { accessToken, tokenExpiresAt } = credential;
        if (
          typeof accessToken !== 'string' ||
          accessToken.length > 16_384 ||
          accessToken.trim() !== accessToken ||
          !/^[\w.~+/-]+=*$/u.test(accessToken) ||
          !Number.isSafeInteger(tokenExpiresAt)
        )
          return null;

        const dispatchDeadline = Math.min(expiresAt, tokenExpiresAt);
        const dispatchOpen = () =>
          !signal.aborted &&
          exactRenewal(binding, work) &&
          now() < dispatchDeadline;
        const deadline =
          performance.now() + Math.max(0, dispatchDeadline - now());
        if (!dispatchOpen()) return null;
        const quota = await reserveJumiaRequestSlot({
          deadline,
          signal,
          isCurrent: dispatchOpen,
        });
        if (!quota || !dispatchOpen()) return null;

        const current = {
          work,
          signal,
          url,
          token: accessToken,
          renewalExpiresAt: expiresAt,
          dispatchOpen,
          quota,
          armed: false,
        };
        prepared = current;
        return Object.freeze({
          consume: () => {
            // The reconciler must explicitly authorize its next callback.
            // Spend the actual shared permit only at the physical wire edge.
            if (prepared !== current || current.armed || !dispatchOpen())
              return false;
            current.armed = true;
            return true;
          },
        });
      } catch {
        return null;
      }
    },

    async readStockFeedOnce(work, signal) {
      const current = prepared;
      if (!current?.armed || current.work !== work || current.signal !== signal)
        return HELD;
      prepared = null;
      try {
        if (!current.dispatchOpen()) return HELD;
        // Dispatch liveness and response liveness are distinct. A response
        // may arrive after the quota/token expires, never after its renewal.
        const deadline = Math.min(
          current.renewalExpiresAt,
          now() + RESPONSE_TIMEOUT_MS
        );
        const budget = Math.max(0, deadline - now());
        if (!budget) return HELD;
        const requestSignal = AbortSignal.any([
          signal,
          AbortSignal.timeout(Math.ceil(budget)),
        ]);
        const remaining = () =>
          requestSignal.aborted ? 0 : Math.max(0, deadline - now());
        const init = {
          method: 'GET',
          redirect: 'error',
          cache: 'no-store',
          headers: {
            authorization: `Bearer ${current.token}`,
            accept: 'application/json',
          },
          signal: requestSignal,
        } satisfies RequestInit;
        if (
          !remaining() ||
          !current.dispatchOpen() ||
          current.quota.consume() !== true ||
          !current.dispatchOpen() ||
          !remaining()
        )
          return HELD;
        const response = await sendJumiaSingleHttpsAttempt(current.url, init);
        if (
          !remaining() ||
          response.status !== 200 ||
          response.redirected ||
          response.url !== current.url ||
          response.headers.has('content-range') ||
          response.headers
            .get('content-type')
            ?.split(';')[0]
            ?.trim()
            .toLowerCase() !== 'application/json'
        ) {
          discardJumiaPreflightBody(response.body);
          return HELD;
        }
        const raw = await readBoundedJumiaPreflightText(
          response,
          requestSignal,
          remaining
        );
        if (raw.kind !== 'read' || !remaining()) return HELD;
        const result = parseBoundedUniqueJumiaJson(raw.text);
        return result && remaining()
          ? { status: 200, hasContentRange: false, body: result.body }
          : HELD;
      } catch {
        // No token, provider reply or exception crosses this boundary.
        return HELD;
      }
    },
  };
}
