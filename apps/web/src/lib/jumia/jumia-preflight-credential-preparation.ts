import 'server-only';
import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import type { z } from 'zod';
import { jumiaPreflightCredentialReplySchema as projection } from '@/schemas/jumia/preflight-credential-reply';
import { jumiaPreflightWorkerSchemas } from '@/schemas/jumia/preflight-worker';
import { jumiaAuthorizationCrypto } from './authorization-crypto';
import { attemptedJumiaPreflightFailure } from './jumia-preflight-attempt-failure';
import {
  isJumiaPreflightAdmissionAllowed as admissible,
  ceilJumiaObservationOpenedAt,
  createJumiaPreflightCredentialFence as createFence,
} from './jumia-preflight-credential-preparation-fence';
import { createJumiaPreflightLookupTransport } from './jumia-preflight-lookup-transport';
import {
  type JumiaPreflightObservationTicket,
  parseJumiaPreflightObservationTicket,
} from './jumia-preflight-observation-ticket';
import type { runJumiaPreflightProofObservation as runProof } from './jumia-preflight-proof-observation';
import type { ProofObservationPortBudget as ReaderFence } from './jumia-preflight-proof-observation-fence';
import { createJumiaPreflightShopsTransport } from './jumia-preflight-shops-transport';
import { compareJumiaPreflightUtcExpiry as compareExpiry } from './jumia-preflight-utc-expiry';
import type { runJumiaPreflightTick } from './run-jumia-preflight-tick';

type Ticket = JumiaPreflightObservationTicket;
type PrepareObservation = Parameters<typeof runProof>[1]['prepareObservation'];
type PreparePage = Parameters<typeof runJumiaPreflightTick>[0]['preparePage'];
type Claim = Parameters<PreparePage>[2];
type ClaimScope = Parameters<PreparePage>[3];
type Send = Parameters<typeof createJumiaPreflightShopsTransport>[2];
type Ports = Readonly<{
  readObservation: (ticket: Ticket, fence: ReaderFence) => Promise<unknown>;
  readClaim: (
    claim: Claim,
    scope: ClaimScope,
    fence: ReaderFence
  ) => Promise<unknown>;
  getEncryptionKey: () => string | undefined;
  send: Send;
}>;

const unavailablePage = { kind: 'not-prepared' } as const;
const notSent = (reason: 'deadline' | 'used') =>
  ({
    kind: 'temporary-failure',
    phase: 'not-sent',
    reason,
  }) as const;
const projectionKeys = Object.keys(projection.unwrap().shape);

type Fence = ReturnType<typeof createFence>;

function readProjection(
  raw: unknown,
  merchantId: string,
  exactExpiry?: string
) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    types.isProxy(raw) ||
    Object.getPrototypeOf(raw) !== Object.prototype ||
    Reflect.ownKeys(raw).length !== projectionKeys.length ||
    !projectionKeys.every((key) => {
      const field = Object.getOwnPropertyDescriptor(raw, key);
      return field?.enumerable === true && Object.hasOwn(field, 'value');
    })
  )
    return null;
  const row = projection.safeParse(raw).data;
  return row?.merchantId === merchantId &&
    (exactExpiry === undefined || row.tokenExpiresAt === exactExpiry)
    ? row
    : null;
}

function openAccessToken(
  row: z.infer<typeof projection>,
  getKey: Ports['getEncryptionKey']
) {
  // The legacy reader accepts v1 without AAD. Verify the same wire envelope
  // is v2 before calling it; do not offer a fallback decrypt or refresh path.
  const envelope = Buffer.from(row.credentialCiphertext, 'base64url');
  if (
    envelope.toString('base64url') !== row.credentialCiphertext ||
    JSON.parse(envelope.toString('utf8'))?.v !== 2
  )
    return null;
  const key = getKey();
  if (!key) return null;
  const { accessToken } = jumiaAuthorizationCrypto.decrypt(
    row.credentialCiphertext,
    key,
    jumiaAuthorizationCrypto.buildAuthorizationContext(
      row.merchantId,
      row.clientKeyHash
    )
  );
  return accessToken.length <= 8192 && /^[\w.~+/-]+=*$/.test(accessToken)
    ? accessToken
    : null;
}

function sealObservation(
  ticket: Ticket,
  fence: Fence,
  accessToken: string,
  tokenExpiresAt: number,
  send: Send
): NonNullable<Awaited<ReturnType<PrepareObservation>>> {
  let observe:
    | ReturnType<typeof createJumiaPreflightShopsTransport>['observe']
    | undefined = createJumiaPreflightShopsTransport(
    ticket.scope,
    {
      ...ticket.scope,
      accessToken,
      tokenExpiresAt,
    },
    (url, init) => {
      if (!fence.remaining()) throw new Error('Observation no longer current');
      return send(url, init);
    }
  ).observe;
  return Object.freeze({
    observationId: ticket.observationId,
    grantRevision: ticket.grantRevision,
    getAdmissionBudget: () => (observe ? fence.admission() : null),
    async observe(budget: ReaderFence, admit: () => boolean) {
      const dispatch = observe;
      observe = undefined;
      if (!dispatch) return false;
      try {
        const original = fence.reader();
        const current = () =>
          budget.isCurrent() === true && original.isCurrent();
        if (!current()) return false;
        const observed = await dispatch(
          {
            deadline: Math.min(original.deadline, budget.deadline),
            signal: AbortSignal.any([original.signal, budget.signal]),
          },
          () => admissible(admit, current)
        );
        return observed && current();
      } catch {
        return false;
      }
    },
  });
}

function requestFromClaim(claim: Claim): Parameters<PreparePage>[0] {
  return Object.freeze({
    merchantId: claim.merchantId,
    integrationId: claim.integrationId,
    authorizationId: claim.authorizationId,
    environment: claim.environment,
    businessClientCode: claim.businessClientCode,
    shopId: claim.checkpoint.scope.shopId,
    sellerSku: claim.checkpoint.scope.sellerSku,
    cursor: claim.checkpoint.expectedCursor,
  });
}

function sealPage(
  request: ReturnType<typeof requestFromClaim>,
  fence: Fence,
  accessToken: string,
  send: Send
): Extract<Awaited<ReturnType<PreparePage>>, { kind: 'prepared' }> {
  let sent = false;
  let lookup:
    | ReturnType<typeof createJumiaPreflightLookupTransport>
    | undefined = createJumiaPreflightLookupTransport(
    request,
    { ...request, accessToken },
    (url, init) => {
      if (init.signal?.aborted || !fence.remaining())
        throw new Error('Page no longer current');
      sent = true;
      return send(url, init);
    }
  );
  return Object.freeze({
    kind: 'prepared',
    request,
    getAdmissionBudget: () => (lookup ? fence.admission() : null),
    async send(admit: () => boolean) {
      const dispatch = lookup;
      lookup = undefined;
      if (!dispatch) return notSent('used');
      const delay = fence.remaining();
      if (!delay) return notSent('deadline');
      const original = fence.reader();
      const timeout = new AbortController();
      const signal = AbortSignal.any([original.signal, timeout.signal]);
      const timer = setTimeout(() => timeout.abort(), Math.ceil(delay));
      const interrupted = Promise.withResolvers<null>();
      const onAbort = () => interrupted.resolve(null);
      signal.addEventListener('abort', onAbort, { once: true });
      const current = () => !signal.aborted && original.isCurrent();
      const expired = () =>
        sent ? attemptedJumiaPreflightFailure('deadline') : notSent('deadline');
      try {
        const reply = await Promise.race([
          dispatch(request, { deadline: original.deadline, signal }, () =>
            admissible(admit, current)
          ),
          interrupted.promise,
        ]);
        return reply && current() ? reply : expired();
      } catch {
        return expired();
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
    },
  });
}

/** Dormant adapter: accepts no generic credential resolver, emits sealed attempts only. */
export function createJumiaPreflightCredentialPreparation(
  ports: Ports
): Readonly<{
  prepareObservation: PrepareObservation;
  preparePage: PreparePage;
}> {
  const { readObservation, readClaim, getEncryptionKey, send } = ports;
  return Object.freeze({
    async prepareObservation(rawTicket, budget) {
      try {
        const ticket = parseJumiaPreflightObservationTicket(rawTicket);
        if (!ticket || typeof send !== 'function') return null;
        const fence = createFence(
          budget,
          Date.parse(ticket.expiresAt),
          ceilJumiaObservationOpenedAt(ticket.openedAt),
          budget.isCurrent
        );
        if (!fence.remaining()) return null;
        const raw = await readObservation(ticket, fence.reader());
        if (!fence.remaining()) return null;
        const row = readProjection(raw, ticket.scope.merchantId);
        if (!row || compareExpiry(row.scopeExpiresAt, ticket.expiresAt) !== 0)
          return null;
        const expiry = Date.parse(row.tokenExpiresAt);
        if (!fence.cap(expiry)) return null;
        const token = openAccessToken(row, getEncryptionKey);
        return token && fence.remaining()
          ? sealObservation(ticket, fence, token, expiry, send)
          : null;
      } catch {
        return null;
      }
    },
    async preparePage(input, budget, rawClaim, rawScope) {
      try {
        const claim =
          jumiaPreflightWorkerSchemas.claimSchema.safeParse(rawClaim).data;
        const scope =
          jumiaPreflightWorkerSchemas.claimScopeSchema.safeParse(rawScope).data;
        if (!claim || !scope || typeof send !== 'function')
          return unavailablePage;
        const request = requestFromClaim(claim);
        if (
          !Object.entries(request).every(
            ([key, value]) => input[key as keyof typeof request] === value
          )
        )
          return unavailablePage;
        const fence = createFence(
          budget,
          Math.min(Date.parse(claim.deadline), Date.parse(scope.tokenExpiresAt))
        );
        if (!fence.remaining()) return unavailablePage;
        const raw = await readClaim(claim, scope, fence.reader());
        if (!fence.remaining()) return unavailablePage;
        const row = readProjection(raw, claim.merchantId, scope.tokenExpiresAt);
        // The database traversal cutoff can precede the signed worker lease.
        const withinClaim =
          row && compareExpiry(row.scopeExpiresAt, claim.deadline) <= 0;
        if (!withinClaim || !fence.cap(Date.parse(row.scopeExpiresAt)))
          return unavailablePage;
        const token = openAccessToken(row, getEncryptionKey);
        return token && fence.remaining()
          ? sealPage(request, fence, token, send)
          : unavailablePage;
      } catch {
        return unavailablePage;
      }
    },
  });
}
