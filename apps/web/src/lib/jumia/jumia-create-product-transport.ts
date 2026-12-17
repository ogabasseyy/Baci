import 'server-only';
import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { JumiaCreateProduct } from '@/schemas/jumia/create-product';
import { withinJumiaCreateDeadline } from './jumia-create-product-transport-deadline';
import {
  prepareJumiaCreateWireBody,
  readJumiaCreateWireReceipt,
} from './jumia-create-product-wire';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const CREATE_URLS = {
  production: 'https://vendor-api.jumia.com/feeds/products/create',
  staging: 'https://vendor-api-staging.jumia.com/feeds/products/create',
} as const;
const COMMIT_ACK_MS = 250;
const OPERATION_MS = 30_000;
const NOT_DISPATCHED = Object.freeze({ kind: 'not-dispatched' } as const);

type Scope = Readonly<{
  environment: keyof typeof CREATE_URLS;
  merchantId: string;
  integrationId: string;
  authorizationId: string;
  grantRevision: string;
  shopId: string;
  businessClientCode: string;
  countryCode: 'NG';
  localCurrency: 'NGN';
}>;
type Selection = Readonly<{
  scope: Scope;
  batchId: string;
  epochId: string;
  feedGroupId: string;
  attributeSetId: string;
  categoryCode: number;
  requestFingerprint: string;
  sourceDigest: string;
  expiresAt: number;
}>;

export type JumiaCreateWork = Selection &
  Readonly<{ products: readonly JumiaCreateProduct[] }>;

export type JumiaCreateCommitFrame = Selection &
  Readonly<{
    proofId: string;
    attemptId: string;
    dispatchBefore: number;
    sellerSkus: readonly string[];
    wireSha256: string;
  }>;

type Credential = Readonly<{
  scope: Scope;
  proofId: string;
  activeBusinessClientCodes: readonly string[];
  expiresAt: number;
  accessToken: string;
}>;

type Ports = Readonly<{
  /** Trusted, bounded proof and bearer for this exact selection and current
   * authorization revision. A display status is not provider scope proof. */
  getCredential: (
    selection: Selection,
    signal: AbortSignal
  ) => Promise<Credential | null>;
  /**
   * One trusted transaction must validate the exact live merchant, grant,
   * selection, proof, feed group, SKU set, independently accepted source
   * digest and exact wire digest, and recheck current eligibility (including
   * duplicate gates and dispatch hold). Atomically consume the logical feed
   * group across processes/leases, charge the shared scoped quota, and insert
   * a durable unknown attempt with this fresh attempt ID. Unknown/ack loss is
   * never returned to the dispatchable state by this port.
   *
   * Only a positive fresh transaction COMMIT acknowledgment may return
   * { status: 'committed', frame } with every field echoed exactly. Statement
   * success, retry/readback, existing rows or a boolean grant no send authority.
   * No backend adapter exists in this disabled slice.
   */
  commit: (
    frame: JumiaCreateCommitFrame,
    signal: AbortSignal
  ) => Promise<unknown>;
}>;

type Outcome =
  | typeof NOT_DISPATCHED
  | Readonly<{ kind: 'unknown'; attemptId: string }>
  | Readonly<{ kind: 'receipt'; attemptId: string; feedId: string }>;

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value
    ) &&
    value.length === 36
  );
}

function isSha256(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 64 &&
    /^[a-f0-9]+$/u.test(value)
  );
}

function isExactBusinessClient(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    !/[\p{Cc}\p{Cs}]/u.test(value) &&
    Buffer.byteLength(value) <= 256 &&
    !['default', 'oauth'].includes(value.toLowerCase())
  );
}

function snapshotSelection(work: JumiaCreateWork): Selection | null {
  const {
    scope: {
      environment,
      merchantId,
      integrationId,
      authorizationId,
      grantRevision,
      shopId,
      businessClientCode,
      countryCode,
      localCurrency,
    },
    batchId,
    epochId,
    feedGroupId,
    attributeSetId,
    categoryCode,
    requestFingerprint,
    sourceDigest,
    expiresAt,
  } = work;
  if (
    (environment !== 'staging' && environment !== 'production') ||
    ![
      merchantId,
      integrationId,
      authorizationId,
      shopId,
      batchId,
      epochId,
      feedGroupId,
      attributeSetId,
    ].every(isUuid) ||
    typeof grantRevision !== 'string' ||
    !/^[1-9][0-9]{0,18}$/u.test(grantRevision) ||
    grantRevision.trim() !== grantRevision ||
    BigInt(grantRevision) > 9223372036854775807n ||
    countryCode !== 'NG' ||
    localCurrency !== 'NGN' ||
    !isExactBusinessClient(businessClientCode) ||
    !Number.isSafeInteger(categoryCode) ||
    categoryCode < 1 ||
    !isSha256(requestFingerprint) ||
    !isSha256(sourceDigest) ||
    !Number.isSafeInteger(expiresAt)
  )
    return null;
  return Object.freeze({
    scope: Object.freeze({
      environment,
      merchantId,
      integrationId,
      authorizationId,
      grantRevision,
      shopId,
      businessClientCode,
      countryCode,
      localCurrency,
    }),
    batchId,
    epochId,
    feedGroupId,
    attributeSetId,
    categoryCode,
    requestFingerprint,
    sourceDigest,
    expiresAt,
  });
}

/** Detached and disabled: no route, scheduler, flag, fallback client, or DB
 * adapter constructs this. A factory instance represents one logical feed
 * execution. Cross-process one-shot semantics belong to the trusted commit. */
export function makeJumiaCreateProductTransport(ports: Ports) {
  let consumed = false;
  return async (
    work: JumiaCreateWork,
    signal: AbortSignal
  ): Promise<Outcome> => {
    if (consumed) return NOT_DISPATCHED;
    consumed = true;
    const now = createJumiaDeadlineClock();
    let attemptId: string | undefined;
    try {
      if (signal.aborted) return NOT_DISPATCHED;
      const selection = snapshotSelection(work);
      if (!selection) return NOT_DISPATCHED;
      const deadline = Math.min(selection.expiresAt, now() + OPERATION_MS);
      if (now() >= deadline) return NOT_DISPATCHED;
      const wire = prepareJumiaCreateWireBody(work.products, {
        ...selection.scope,
        categoryCode: selection.categoryCode,
      });
      if (!wire) return NOT_DISPATCHED;

      const credential = await withinJumiaCreateDeadline(
        signal,
        deadline,
        now,
        (bounded) => ports.getCredential(selection, bounded)
      );
      if (
        !credential ||
        !isDeepStrictEqual(credential.scope, selection.scope) ||
        !Array.isArray(credential.activeBusinessClientCodes) ||
        credential.activeBusinessClientCodes.length !== 1 ||
        credential.activeBusinessClientCodes[0] !==
          selection.scope.businessClientCode ||
        !isUuid(credential.proofId) ||
        !Number.isSafeInteger(credential.expiresAt) ||
        typeof credential.accessToken !== 'string' ||
        credential.accessToken.length > 16_384 ||
        !/^[\w.~+/-]+=*$/u.test(credential.accessToken) ||
        credential.accessToken.trim() !== credential.accessToken
      )
        return NOT_DISPATCHED;
      const token = credential.accessToken;
      const dispatchBefore = Math.floor(
        Math.min(deadline, credential.expiresAt, now() + COMMIT_ACK_MS)
      );
      const frame: JumiaCreateCommitFrame = Object.freeze({
        ...selection,
        proofId: credential.proofId,
        attemptId: randomUUID(),
        dispatchBefore,
        sellerSkus: wire.sellerSkus,
        wireSha256: createHash('sha256').update(wire.body).digest('hex'),
      });
      const ack = await withinJumiaCreateDeadline(
        signal,
        dispatchBefore,
        now,
        (bounded) => ports.commit(frame, bounded)
      );
      if (
        !isDeepStrictEqual(ack, { status: 'committed', frame }) ||
        signal.aborted ||
        now() >= dispatchBefore
      )
        return NOT_DISPATCHED;

      // Once acknowledged, keep the durable unknown attempt even if no wire
      // result comes back. Neither a 401 nor a redirect authorizes a retry.
      attemptId = frame.attemptId;
      const url = CREATE_URLS[selection.scope.environment];
      const receipt = await withinJumiaCreateDeadline(
        signal,
        deadline,
        now,
        async (bounded) => {
          if (bounded.aborted || now() >= dispatchBefore) return null;
          const response = await sendJumiaSingleHttpsAttempt(url, {
            method: 'POST',
            redirect: 'error',
            headers: {
              authorization: `Bearer ${token}`,
              accept: 'application/json',
              'content-type': 'application/json',
            },
            body: wire.body,
            signal: bounded,
          });
          return readJumiaCreateWireReceipt(response, url, bounded);
        }
      );
      return receipt?.kind === 'receipt' && receipt.feedId !== token
        ? { kind: 'receipt', attemptId, feedId: receipt.feedId }
        : { kind: 'unknown', attemptId };
    } catch {
      return attemptId ? { kind: 'unknown', attemptId } : NOT_DISPATCHED;
    }
  };
}
