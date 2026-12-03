import 'server-only';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { getCronSecret } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createScopedClient } from '@/lib/supabase/scoped';
import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';
import { jumiaPreflightProofRpcSchemas } from '@/schemas/jumia/preflight-proof-rpc';
import {
  parseJumiaPreflightObservationTicket,
  type JumiaPreflightObservationTicket as Ticket,
} from './jumia-preflight-observation-ticket';

const RPC_TIMEOUT_MS = 5000;
const JWT_SECONDS = 15;
const {
  environment,
  uuid: id,
  candidate,
  target: targetSchema,
  receipt: receiptSchema,
} = jumiaPreflightProofRpcSchemas;
type Budget = Readonly<{
  deadline: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
}>;
type Reply = { data: unknown; error: unknown; status: number };
type Request = {
  retry: (enabled: boolean) => {
    abortSignal: (signal: AbortSignal) => PromiseLike<Reply>;
  };
};
type Issue = (issue: {
  iat: number;
  exp: number;
  current: () => boolean;
  guardedFetch: typeof globalThis.fetch;
}) => Request | undefined;

// Undefined is an unknown acknowledgement, never a SQL null/false.
async function dispatch(budget: Budget, build: Issue): Promise<unknown> {
  try {
    const { deadline, signal: caller, isCurrent } = budget;
    const started = performance.now();
    const remaining = deadline - started;
    if (!Number.isFinite(remaining) || remaining < 1 || caller.aborted)
      return undefined;
    const limit = Math.min(Math.floor(remaining), RPC_TIMEOUT_MS);
    const expires = started + limit;
    const signal = AbortSignal.any([caller, AbortSignal.timeout(limit)]);
    let refused = false;
    const current = () => {
      if (refused) return false;
      try {
        const live = () => {
          const now = performance.now();
          return !signal.aborted && now >= started && now < expires;
        };
        refused = !live() || isCurrent() !== true || !live();
      } catch {
        refused = true;
      }
      return !refused;
    };
    if (!current()) return undefined;
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + JWT_SECONDS;
    if (!Number.isSafeInteger(iat) || iat <= 0 || exp > 99999999999)
      return undefined;

    // The SDK can suspend while preparing auth. Recheck at the actual wire
    // boundary, and permit exactly one fetch without retries or redirects.
    let sent = false;
    const guardedFetch: typeof globalThis.fetch = (input, init) => {
      if (sent || !current()) {
        throw new DOMException('Request not dispatched', 'AbortError');
      }
      sent = true;
      return globalThis.fetch(input, { ...init, signal, redirect: 'error' });
    };
    const request = build({ iat, exp, current, guardedFetch })
      ?.retry(false)
      .abortSignal(signal);
    if (!request) return undefined;
    let onAbort: () => void = () => undefined;
    const aborted = new Promise<undefined>((resolve) => {
      onAbort = () => resolve(undefined);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      if (!current()) return undefined;
      const result = await Promise.race([
        request.then((reply) => reply),
        aborted,
      ]);
      return current() && result?.status === 200 && result.error === null
        ? result.data
        : undefined;
    } finally {
      refused = true;
      signal.removeEventListener('abort', onAbort);
    }
  } catch {
    return undefined;
  }
}

function canonicalTicket(value: unknown): Ticket | undefined {
  const ticket = parseJumiaPreflightObservationTicket(value);
  if (!ticket) return undefined;
  const { scope } = ticket;
  const ids = [
    ticket.observationId,
    scope.integrationId,
    scope.merchantId,
    scope.authorizationId,
  ];
  if (ticket.kind === 'accepted-proof')
    ids.push(ticket.scope.batchId, ticket.scope.epochId);
  return ids.every((value) => id.safeParse(value).success) ? ticket : undefined;
}

type Environment = z.infer<typeof environment>;
type Target = Readonly<z.infer<typeof targetSchema>>;
type Receipt = Readonly<z.infer<typeof receiptSchema>>;
type Ports = Readonly<{
  readAnchoredCandidate: (
    env: Environment,
    budget: Budget
  ) => Promise<z.infer<typeof candidate> | null | undefined>;
  beginObservation: (
    env: Environment,
    target: Target,
    budget: Budget
  ) => Promise<Ticket | null | undefined>;
  recordObservation(
    ticket: Ticket,
    budget: Budget
  ): Promise<string | null | undefined>;
  stampReceipt(receipt: Receipt, budget: Budget): Promise<boolean | undefined>;
}>;

export function createJumiaPreflightProofRpcPorts(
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
    async readAnchoredCandidate(env, budget) {
      if (!environment.safeParse(env).success) return undefined;
      const data = await dispatch(
        budget,
        ({ iat, exp, current, guardedFetch }) => {
          const token = signScopedSupabaseJwt({
            aud: 'jumia-preflight-proof',
            role: 'jumia_preflight_proof_writer',
            jumia_proof_context: 'read-anchored-candidate',
            jumia_proof_environment: env,
            iat,
            exp,
            jti: randomUUID(),
          });
          if (!current()) return undefined;
          const client = createScopedClient(token, guardedFetch);
          return client.rpc('read_jumia_preflight_proof_candidate', {
            p_environment: env,
          });
        }
      );
      if (data === null) return null;
      const parsed = candidate.safeParse(data);
      return parsed.success && parsed.data.environment === env
        ? parsed.data
        : undefined;
    },
    async beginObservation(env, input, budget) {
      if (!environment.safeParse(env).success) return undefined;
      const parsed = targetSchema.safeParse(input);
      if (!parsed.success) return undefined;
      const target = parsed.data;
      const targetId =
        target.kind === 'enrollment' ? target.integrationId : target.batchId;
      const data = await dispatch(
        budget,
        ({ iat, exp, current, guardedFetch }) => {
          const token =
            target.kind === 'enrollment'
              ? signScopedSupabaseJwt({
                  aud: 'jumia-preflight-proof',
                  role: 'jumia_preflight_proof_writer',
                  jumia_proof_context: 'begin-enrollment',
                  jumia_proof_environment: env,
                  jumia_proof_target: targetId,
                  iat,
                  exp,
                  jti: randomUUID(),
                })
              : signScopedSupabaseJwt({
                  aud: 'jumia-preflight-proof',
                  role: 'jumia_preflight_proof_writer',
                  jumia_proof_context: 'begin-accepted-proof',
                  jumia_proof_environment: env,
                  jumia_proof_target: targetId,
                  iat,
                  exp,
                  jti: randomUUID(),
                });
          if (!current()) return undefined;
          const client = createScopedClient(token, guardedFetch);
          return client.rpc('begin_jumia_preflight_shops_observation', {
            p_environment: env,
            p_target_id: targetId,
          });
        }
      );
      if (data === null) return null;
      const ticket = canonicalTicket(data);
      if (ticket?.kind !== target.kind || ticket.scope.environment !== env)
        return undefined;
      const ticketTarget =
        ticket.kind === 'enrollment'
          ? ticket.scope.integrationId
          : ticket.scope.batchId;
      return ticketTarget === targetId ? ticket : undefined;
    },
    async recordObservation(input, budget) {
      const ticket = canonicalTicket(input);
      if (!ticket) return undefined;
      const { observationId } = ticket;
      const env = ticket.scope.environment;
      const data = await dispatch(
        budget,
        ({ iat, exp, current, guardedFetch }) => {
          const token =
            ticket.kind === 'enrollment'
              ? signScopedSupabaseJwt({
                  aud: 'jumia-preflight-proof',
                  role: 'jumia_preflight_proof_writer',
                  jumia_proof_context: 'observe-enrollment',
                  jumia_proof_environment: env,
                  iat,
                  exp,
                  jti: observationId,
                })
              : signScopedSupabaseJwt({
                  aud: 'jumia-preflight-proof',
                  role: 'jumia_preflight_proof_writer',
                  jumia_proof_context: 'observe-accepted-proof',
                  jumia_proof_environment: env,
                  iat,
                  exp,
                  jti: observationId,
                });
          if (!current()) return undefined;
          const client = createScopedClient(token, guardedFetch);
          return client.rpc('record_jumia_preflight_shops_observation', {
            p_observation_id: observationId,
          });
        }
      );
      if (data === null) return null;
      const parsed = id.safeParse(data);
      return parsed.success && parsed.data !== observationId
        ? parsed.data
        : undefined;
    },
    async stampReceipt(input, budget) {
      const parsed = receiptSchema.safeParse(input);
      if (!parsed.success) return undefined;
      const { receiptId, batchId, environment: env } = parsed.data;
      const data = await dispatch(
        budget,
        ({ iat, exp, current, guardedFetch }) => {
          const token = signScopedSupabaseJwt({
            aud: 'jumia-preflight-proof',
            role: 'jumia_preflight_proof_writer',
            jumia_proof_context: 'stamp-receipt',
            jumia_proof_environment: env,
            jumia_proof_batch: batchId,
            iat,
            exp,
            jti: receiptId,
          });
          if (!current()) return undefined;
          const client = createScopedClient(token, guardedFetch);
          return client.rpc('stamp_jumia_preflight_proof', {
            p_receipt_id: receiptId,
          });
        }
      );
      return typeof data === 'boolean' ? data : undefined;
    },
  });
}
