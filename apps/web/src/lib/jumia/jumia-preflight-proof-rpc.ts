import 'server-only';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { getCronSecret, getSupabaseUrl } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createScopedClient } from '@/lib/supabase/scoped';
import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';
import { jumiaPreflightProofRpcSchemas } from '@/schemas/jumia/preflight-proof-rpc';
import type { JumiaPreflightObservationTicket as Ticket } from './jumia-preflight-observation-ticket';
import type { ProofObservationPortBudget as Budget } from './jumia-preflight-proof-observation-fence';
import { proofRpcResult } from './jumia-preflight-proof-rpc-result';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const RPC_TIMEOUT_MS = 5000;
const JWT_SECONDS = 15;
const {
  environment,
  uuid: id,
  candidate,
  target: targetSchema,
  receipt: receiptSchema,
} = jumiaPreflightProofRpcSchemas;
type Reply = { data: unknown; error: unknown; status: number };
type Bound = { abortSignal(signal: AbortSignal): PromiseLike<Reply> };
type Request = { retry(enabled: boolean): Bound };
type Path =
  | 'rest/v1/rpc/read_jumia_preflight_proof_candidate'
  | 'rest/v1/rpc/begin_jumia_preflight_shops_observation'
  | 'rest/v1/rpc/record_jumia_preflight_shops_observation'
  | 'rest/v1/rpc/stamp_jumia_preflight_proof';
type Issue = (issue: {
  iat: number;
  exp: number;
  current: () => boolean;
  guardedFetch: typeof globalThis.fetch;
}) => Request | undefined;
// Undefined is an unknown acknowledgement, never a SQL null/false.
async function dispatch(
  { budget, path }: { budget: Budget; path: Path },
  build: Issue
): Promise<unknown> {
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
    // Fence lazy SDK auth at the wire and bypass fetch's implicit 421 replay.
    const target = new URL(path, getSupabaseUrl().trim().replace(/\/?$/, '/'))
      .href;
    let sent = false;
    const guardedFetch: typeof globalThis.fetch = async (input, init) => {
      const body = init?.body;
      if (
        sent ||
        input !== target ||
        init?.method !== 'POST' ||
        typeof body !== 'string' ||
        !current() ||
        !(Date.now() < exp * 1000)
      ) {
        throw new DOMException('Request not dispatched', 'AbortError');
      }
      sent = true;
      const response = await sendJumiaSingleHttpsAttempt(target, {
        method: 'POST',
        headers: init.headers,
        body,
        signal,
        redirect: 'error',
        cache: 'no-store',
      });
      return proofRpcResult.checkedResponse(response, signal, () =>
        current() ? Math.max(0, expires - performance.now()) : 0
      );
    };
    const request = build({ iat, exp, current, guardedFetch })
      ?.retry(false)
      .abortSignal(signal);
    if (!request) return undefined;
    const aborted = Promise.withResolvers<undefined>();
    const onAbort = () => aborted.resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      if (!current()) return undefined;
      const ack = request.then((reply) => reply);
      const result = await Promise.race([ack, aborted.promise]);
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
        { budget, path: 'rest/v1/rpc/read_jumia_preflight_proof_candidate' },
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
        { budget, path: 'rest/v1/rpc/begin_jumia_preflight_shops_observation' },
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
      const ticket = proofRpcResult.canonicalTicket(data);
      if (ticket?.kind !== target.kind || ticket.scope.environment !== env)
        return undefined;
      const ticketTarget =
        ticket.kind === 'enrollment'
          ? ticket.scope.integrationId
          : ticket.scope.batchId;
      return ticketTarget === targetId ? ticket : undefined;
    },
    async recordObservation(input, budget) {
      const ticket = proofRpcResult.canonicalTicket(input);
      if (!ticket) return undefined;
      const { observationId } = ticket;
      const env = ticket.scope.environment;
      const data = await dispatch(
        {
          budget,
          path: 'rest/v1/rpc/record_jumia_preflight_shops_observation',
        },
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
        { budget, path: 'rest/v1/rpc/stamp_jumia_preflight_proof' },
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
