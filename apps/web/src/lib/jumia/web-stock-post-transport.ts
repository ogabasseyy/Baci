import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { getJumiaBaseUrl } from './helpers';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import {
  readCreatedStockReceipt,
  isJumiaStockWireId as validId,
} from './web-stock-created-receipt';
import {
  type JumiaStockLease,
  type JumiaStockLeaseMapping,
  type runJumiaWebStockSend,
  snapshotMappings,
  snapshotScope,
} from './web-stock-sync-send';

type Coordinator = Parameters<typeof runJumiaWebStockSend>[0];
type WirePorts = Pick<
  Coordinator,
  'commitStockAttempt' | 'reserveStockPostPermit' | 'sendStockFeedOnce'
>;
type Work = Parameters<WirePorts['reserveStockPostPermit']>[0];
type Proof = Parameters<WirePorts['reserveStockPostPermit']>[1];
type Scope = JumiaStockLease['scope'];
type Key = Pick<JumiaStockLease, 'leaseId' | 'batchId'>;
type Frame = Readonly<
  Key & {
    proofId: string;
    permitId: string;
    authorityId: string;
    scope: Scope;
    mappings: readonly JumiaStockLeaseMapping[];
    wireSha256: string;
  }
>;
type LocalPermit = Readonly<
  Pick<Frame, 'leaseId' | 'batchId' | 'proofId' | 'permitId'> & {
    expiresAt: number;
  }
>;
type WireStore = Readonly<{
  /** Additional trusted hold-only fence sampled at the physical POST edge. */
  canDispatch?: () => boolean;
  loadCredential: (
    work: Work,
    proof: Proof,
    signal: AbortSignal
  ) => Promise<{
    accessToken: string;
    /** Exact Self Authorization grant or canonical OAuth family used for this token. */
    authorityId: string;
    scope: Scope;
    tokenExpiresAt: number;
  } | null>;
  /** Verify proof, live exact source frame and wire digest in the transaction
   * that inserts the shared quota slot and durable one-shot attempt. Resolve
   * only on a positive COMMIT acknowledgment, never on statement success,
   * transaction-rollback mode, a replay, or a post-timeout readback. */
  commitExactFrame: (frame: Frame, signal: AbortSignal) => Promise<unknown>;
}>;
type Send = (url: string, init: RequestInit) => Promise<Response>;
type Prepared = {
  work: Work;
  proof: Proof;
  permit: LocalPermit;
  frame: Frame;
  body: string;
  url: string;
  token: string;
  deadline: number;
  attemptId: string | null;
};
type Admission = Parameters<WirePorts['commitStockAttempt']>[0];

const ACK_BUDGET_MS = 250;
const RESPONSE_TIMEOUT_MS = 30_000;

function sameScope(left: Scope, right: Scope): boolean {
  return Object.entries(left).every(
    ([key, value]) => right?.[key as keyof Scope] === value
  );
}

function samePermit(left: LocalPermit, right: LocalPermit): boolean {
  return (
    left.batchId === right.batchId &&
    left.leaseId === right.leaseId &&
    left.proofId === right.proofId &&
    left.permitId === right.permitId &&
    left.expiresAt === right.expiresAt
  );
}

function sameAdmission(prepared: Prepared, admission: Admission): boolean {
  return (
    prepared.work === admission.work &&
    prepared.proof === admission.proof &&
    samePermit(prepared.permit, admission.permit)
  );
}

function committedId(value: unknown, frame: Frame): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return null;
  const row = value as Record<string, unknown>;
  return row.status === 'committed' &&
    row.leaseId === frame.leaseId &&
    row.batchId === frame.batchId &&
    row.proofId === frame.proofId &&
    row.authorityId === frame.authorityId &&
    row.permitId === frame.permitId &&
    row.wireSha256 === frame.wireSha256 &&
    validId(row.attemptId)
    ? row.attemptId
    : null;
}

/** Instantiate once for one selected scheduler batch. No raw URL, generic
 * fetch, activation, retry, or independently charged POST quota permit. */
export function createJumiaWebStockPostTransport(
  store: WireStore,
  send: Send = sendJumiaSingleHttpsAttempt
): WirePorts {
  const now = createJumiaDeadlineClock();
  const live = (deadline: number, signal: AbortSignal) =>
    !signal.aborted && Number.isFinite(deadline) && now() < deadline;
  let began = false;
  let prepared: Prepared | null = null;

  return {
    async reserveStockPostPermit(work, proof, signal) {
      if (began || signal.aborted) return null;
      began = true;
      const scope = snapshotScope(work.scope);
      const mappings = snapshotMappings(work.mappings);
      if (
        !scope ||
        !mappings ||
        ![work.batchId, work.leaseId, proof.proofId, scope.shopId].every(
          validId
        ) ||
        !mappings.every((entry) => validId(entry.id)) ||
        new Set(mappings.map((entry) => entry.id)).size !== mappings.length ||
        !sameScope(scope, proof.scope) ||
        proof.activeMarketplaceKeys.length !== 1 ||
        proof.activeMarketplaceKeys[0] !== scope.marketplaceKey ||
        proof.batchId !== work.batchId ||
        proof.leaseId !== work.leaseId ||
        ![work.expiresAt, proof.expiresAt].every(Number.isSafeInteger)
      )
        return null;
      const proofDeadline = Math.min(work.expiresAt, proof.expiresAt);
      if (!live(proofDeadline, signal)) return null;
      const credential = await store.loadCredential(work, proof, signal);
      if (
        !credential ||
        !sameScope(scope, credential.scope) ||
        !validId(credential.authorityId) ||
        !Number.isSafeInteger(credential.tokenExpiresAt) ||
        typeof credential.accessToken !== 'string' ||
        credential.accessToken.length > 16_384 ||
        !/^[\w.~+/-]+=*$/u.test(credential.accessToken)
      )
        return null;
      const expiresAt = Math.min(proofDeadline, credential.tokenExpiresAt);
      if (!live(expiresAt, signal)) return null;
      // Prepare and bind exactly the bytes that will go to the wire, not
      // PostgreSQL JSONB rendering or the unverified original provider SID.
      const body = JSON.stringify({
        products: mappings.map(({ sellerSku, id, stock }) => ({
          sellerSku,
          id,
          stock,
        })),
      });
      const permit = Object.freeze({
        leaseId: work.leaseId,
        batchId: work.batchId,
        proofId: proof.proofId,
        permitId: randomUUID(),
        expiresAt,
      });
      const { expiresAt: _, ...identity } = permit;
      const frame = Object.freeze({
        ...identity,
        authorityId: credential.authorityId,
        scope,
        mappings,
        wireSha256: createHash('sha256').update(body).digest('hex'),
      });
      prepared = {
        work,
        proof,
        permit,
        frame,
        body,
        deadline: expiresAt,
        attemptId: null,
        url: `${getJumiaBaseUrl(scope.environment)}/feeds/products/stock`,
        token: credential.accessToken,
      };
      // This is only a local correlation ID. The quota slot and the unknown
      // attempt are acquired together in commitStockAttempt.
      return permit;
    },

    async commitStockAttempt(admission, signal) {
      const current = prepared;
      if (!current || current.attemptId || !sameAdmission(current, admission))
        return null;
      prepared = null;
      const deadline = Math.min(current.deadline, now() + ACK_BUDGET_MS);
      if (!live(deadline, signal)) return null;
      const timeout = new AbortController();
      const commitSignal = AbortSignal.any([signal, timeout.signal]);
      const aborted = Promise.withResolvers<null>();
      const stop = () => aborted.resolve(null);
      commitSignal.addEventListener('abort', stop, { once: true });
      const timer = setTimeout(
        () => timeout.abort(),
        Math.ceil(deadline - now())
      );
      try {
        if (!live(deadline, commitSignal)) return null;
        const receipt = await Promise.race([
          store.commitExactFrame(current.frame, commitSignal),
          aborted.promise,
        ]);
        const attemptId = committedId(receipt, current.frame);
        if (!attemptId || !live(deadline, commitSignal)) return null;
        prepared = { ...current, attemptId, deadline };
        const { expiresAt: _, ...identity } = current.permit;
        return Object.freeze({ ...identity, attemptId });
      } finally {
        clearTimeout(timer);
        commitSignal.removeEventListener('abort', stop);
      }
    },

    async sendStockFeedOnce(input, signal) {
      const current = prepared;
      if (!current?.attemptId || !sameAdmission(current, input)) return null;
      prepared = null;
      const { batchId, leaseId, proofId, permitId } = current.permit;
      if (
        input.claim.attemptId !== current.attemptId ||
        input.claim.batchId !== batchId ||
        input.claim.leaseId !== leaseId ||
        input.claim.proofId !== proofId ||
        input.claim.permitId !== permitId ||
        JSON.stringify({ products: input.products }) !== current.body ||
        !live(current.deadline, signal)
      )
        return null;
      // Admission expiry is a ban on dispatch, not on recording a known
      // response from an already-admitted send under the original lease.
      const deadline = Math.min(
        current.work.expiresAt,
        now() + RESPONSE_TIMEOUT_MS
      );
      const remaining = () =>
        signal.aborted ? 0 : Math.max(0, deadline - now());
      const requestSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.ceil(remaining())),
      ]);
      if (
        requestSignal.aborted ||
        !remaining() ||
        !live(current.deadline, signal) ||
        (store.canDispatch !== undefined && store.canDispatch() !== true)
      )
        return null;
      try {
        const response = await send(current.url, {
          method: 'POST',
          body: current.body,
          redirect: 'error',
          headers: {
            authorization: `Bearer ${current.token}`,
            accept: 'application/json',
            'content-type': 'application/json',
          },
          signal: requestSignal,
        });
        return await readCreatedStockReceipt(
          response,
          current.url,
          requestSignal,
          remaining
        );
      } catch {
        // The durable unknown attempt stays held; never refresh/resend here.
        return null;
      }
    },
  };
}
