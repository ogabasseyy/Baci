import 'server-only';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { getCronSecret, getSupabaseUrl } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createScopedClient } from '@/lib/supabase/scoped';
import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';
import { jumiaPreflightCredentialReplySchema } from '@/schemas/jumia/preflight-credential-reply';
import { jumiaPreflightProofRpcSchemas } from '@/schemas/jumia/preflight-proof-rpc';
import { jumiaPreflightWorkerSchemas } from '@/schemas/jumia/preflight-worker';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import {
  parseJumiaPreflightObservationTicket,
  type JumiaPreflightObservationTicket as Ticket,
} from './jumia-preflight-observation-ticket';
import type { ProofObservationPortBudget as Fence } from './jumia-preflight-proof-observation-fence';
import { compareJumiaPreflightUtcExpiry } from './jumia-preflight-utc-expiry';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const CREDENTIAL_RPC = 'read_jumia_preflight_scheduler_credential';
const MAX_RPC_MS = 5000;
const MAX_RPC_BODY_BYTES = 512 * 1024;
const JWT_TTL_SECONDS = 15;
const MAX_JWT_SECONDS = 99_999_999_999;
const { claimSchema, claimScopeSchema } = jumiaPreflightWorkerSchemas;
type Claim = z.infer<typeof claimSchema>;
type Scope = z.infer<typeof claimScopeSchema>;
type Reply = z.infer<typeof jumiaPreflightCredentialReplySchema>;
type Ports = Readonly<{
  readObservation: (ticket: Ticket, fence: Fence) => Promise<Reply | null>;
  readClaim: (
    claim: Claim,
    scope: Scope,
    fence: Fence
  ) => Promise<Reply | null>;
}>;
type Read =
  | { kind: 'observation'; ticket: Ticket }
  | { kind: 'claim'; claim: Claim; scope: Scope };
const canonicalIds = (...ids: string[]) =>
  ids.every((id) => jumiaPreflightProofRpcSchemas.uuid.safeParse(id).success);

function observationOpenedAt(openedAt: string): number {
  // SQL timestamps can carry microseconds. Round the start up rather than
  // treating a not-yet-open observation as current within its first ms.
  const fraction = /\.(\d{4,6})/.exec(openedAt)?.[1];
  return (
    Date.parse(openedAt) + (/[1-9]/.test(fraction?.slice(3) ?? '') ? 1 : 0)
  );
}

async function readCredential(read: Read, fence: Fence): Promise<Reply | null> {
  const observation = read.kind === 'observation' ? read.ticket : null;
  const claim = read.kind === 'claim' ? read.claim : null;
  const scope = read.kind === 'claim' ? read.scope : null;
  const wallStart = observation ? observationOpenedAt(observation.openedAt) : 0;
  const cutoff =
    read.kind === 'observation' ? read.ticket.expiresAt : read.claim.deadline;
  const wallDeadline = Math.min(
    Date.parse(cutoff),
    scope ? Date.parse(scope.tokenExpiresAt) : Number.POSITIVE_INFINITY
  );
  const { deadline, signal: caller, isCurrent } = fence;
  const anchor = { mono: performance.now(), wall: Date.now() };
  let { mono: lastMono, wall: lastWall } = anchor;
  if (
    !Number.isFinite(deadline) ||
    !Number.isFinite(lastMono) ||
    lastMono < 0 ||
    !Number.isSafeInteger(lastWall) ||
    !Number.isFinite(wallDeadline) ||
    lastWall < wallStart ||
    !(caller instanceof AbortSignal) ||
    caller.aborted
  )
    return null;
  const expires = Math.min(
    deadline,
    lastMono + MAX_RPC_MS,
    lastMono + (wallDeadline - lastWall)
  );
  const timeout = new AbortController();
  const signal = AbortSignal.any([caller, timeout.signal]);
  let jwtDeadline = wallDeadline;
  const liveBudget = () => {
    const mono = performance.now();
    const wall = Date.now();
    if (
      signal.aborted ||
      !Number.isFinite(mono) ||
      !Number.isSafeInteger(wall) ||
      mono < lastMono ||
      wall < lastWall ||
      mono >= expires ||
      wall >= jwtDeadline
    )
      return 0;
    lastMono = mono;
    lastWall = wall;
    return Math.min(expires - mono, jwtDeadline - wall);
  };
  const remaining = () => {
    try {
      if (liveBudget() && isCurrent() === true) {
        const budget = liveBudget();
        if (budget) return budget;
      }
    } catch {
      // A caller fence that cannot confirm liveness is closed.
    }
    timeout.abort();
    return 0;
  };

  if (!remaining()) return null;
  const iat = Math.floor(lastWall / 1000);
  const exp = iat + JWT_TTL_SECONDS;
  if (iat <= 0 || exp > MAX_JWT_SECONDS) return null;
  jwtDeadline = Math.min(jwtDeadline, exp * 1000);
  const token = signScopedSupabaseJwt({
    aud: 'jumia-preflight-credential',
    role: 'jumia_preflight_credential_reader',
    iat,
    exp,
    jti: randomUUID(),
    ...(read.kind === 'observation'
      ? {
          jumia_credential_read_context: 'observation',
          jumia_credential_read_environment: read.ticket.scope.environment,
          jumia_credential_read_grant_revision: read.ticket.grantRevision,
          jumia_credential_read_target: read.ticket.observationId,
        }
      : {
          jumia_credential_read_context: 'claim',
          jumia_credential_read_environment: read.claim.environment,
          jumia_credential_read_grant_revision: read.scope.grantRevision,
          jumia_credential_read_target: read.claim.claimToken,
          jumia_credential_read_epoch: read.scope.epochId,
        }),
  });
  if (!remaining()) return null;

  const base = new URL(getSupabaseUrl().trim());
  if (
    base.protocol !== 'https:' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    return null;
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const target = new URL(`rest/v1/rpc/${CREDENTIAL_RPC}`, base).href;

  // PostgREST awaits auth before dispatch. Fence its actual wire and avoid
  // fetch's automatic 421 replay below the SDK retry/redirect settings.
  let sent = false;
  const guardedFetch: typeof globalThis.fetch = async (input, init) => {
    const body = init?.body;
    if (
      sent ||
      input !== target ||
      init?.method !== 'POST' ||
      typeof body !== 'string' ||
      body.length === 0 ||
      Buffer.byteLength(body, 'utf8') > MAX_RPC_BODY_BYTES ||
      !remaining()
    )
      throw new DOMException('Read closed', 'AbortError');
    sent = true;
    const response = await sendJumiaSingleHttpsAttempt(target, {
      method: 'POST',
      headers: init.headers,
      body,
      cache: 'no-store',
      signal,
      redirect: 'error',
    });
    if (response.status !== 200) {
      discardJumiaPreflightBody(response.body);
      throw new Error('Credential read unavailable');
    }
    const readback = await readBoundedJumiaPreflightJson(
      response,
      signal,
      remaining
    );
    if (readback.kind !== 'json')
      throw new Error('Credential read unavailable');
    return Response.json(readback.body);
  };
  const request = createScopedClient(token, guardedFetch)
    .rpc(CREDENTIAL_RPC, {
      p_observation_id: observation?.observationId ?? null,
      p_claim: claim,
    })
    .retry(false)
    .abortSignal(signal);
  const budget = remaining();
  if (!budget) return null;
  const stopped = Promise.withResolvers<null>();
  const onAbort = () => stopped.resolve(null);
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => timeout.abort(), Math.ceil(budget));
  try {
    const reply = await Promise.race([
      request.then((result) => result),
      stopped.promise,
    ]);
    if (!remaining() || reply?.status !== 200 || reply.error !== null)
      return null;
    const parsed = jumiaPreflightCredentialReplySchema.safeParse(reply.data);
    if (!parsed.success) return null;
    const { data: envelope } = parsed;
    const order = compareJumiaPreflightUtcExpiry(
      envelope.scopeExpiresAt,
      cutoff
    );
    // Retire at the earlier floored millisecond, also projected from the
    // original anchor so a wall-clock correction cannot extend the read.
    const usableMs =
      Math.min(
        Date.parse(envelope.scopeExpiresAt),
        Date.parse(envelope.tokenExpiresAt)
      ) - anchor.wall;
    if (
      envelope.merchantId !==
        (observation?.scope.merchantId ?? claim?.merchantId) ||
      (scope && envelope.tokenExpiresAt !== scope.tokenExpiresAt) ||
      !(observation ? order === 0 : order <= 0) ||
      !remaining() ||
      !(usableMs > Math.max(lastWall - anchor.wall, lastMono - anchor.mono))
    )
      return null;
    return envelope;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    timeout.abort();
  }
}

/** Opens only the protected, exact scheduler reads; SQL remains authoritative. */
export function createJumiaPreflightCredentialRpc(
  headers: Headers
): Ports | null {
  try {
    const secret = getCronSecret();
    if (!secret?.trim() || hasValidCronSecret(headers, secret) !== true)
      return null;
  } catch {
    return null;
  }
  return Object.freeze<Ports>({
    async readObservation(input, fence) {
      try {
        const ticket = parseJumiaPreflightObservationTicket(input);
        if (!ticket) return null;
        const { scope, observationId } = ticket;
        const ids = [
          observationId,
          scope.merchantId,
          scope.integrationId,
          scope.authorizationId,
        ];
        if (ticket.kind === 'accepted-proof')
          ids.push(ticket.scope.batchId, ticket.scope.epochId);
        if (!canonicalIds(...ids)) return null;
        return await readCredential({ kind: 'observation', ticket }, fence);
      } catch {
        return null;
      }
    },
    async readClaim(input, inputScope, fence) {
      try {
        const claim = claimSchema.parse(input);
        const scope = claimScopeSchema.parse(inputScope);
        if (
          !canonicalIds(
            claim.claimToken,
            claim.merchantId,
            claim.integrationId,
            claim.authorizationId,
            claim.batchId,
            claim.itemId,
            claim.checkpoint.scope.bindingId
          )
        )
          return null;
        return await readCredential({ kind: 'claim', claim, scope }, fence);
      } catch {
        return null;
      }
    },
  });
}
