import 'server-only';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { getCronSecret, getSupabaseUrl } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createScopedClient } from '@/lib/supabase/scoped';
import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';
import { jumiaPreflightWorkerSchemas } from '@/schemas/jumia/preflight-worker';
import { proofRpcResult } from './jumia-preflight-proof-rpc-result';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const PAGE_CAP = 32;
const RPC_TIMEOUT_MS = 5000;
const JWT_SECONDS = 15;
const { environment, claimSchema, claimScopeSchema, transitionSchema } =
  jumiaPreflightWorkerSchemas;
type Claim = z.infer<typeof claimSchema>;
type ClaimScope = z.infer<typeof claimScopeSchema>;
type Transition = z.infer<typeof transitionSchema>;
type DispatchGate = () => boolean;
type FinishResult =
  | 'applied'
  | 'stale'
  | 'indeterminate'
  | 'interrupted'
  | 'invalid'
  | 'used';
type Work = {
  kind: 'claimed';
  claim: Claim;
  resolveScope: (
    signal?: AbortSignal,
    canDispatch?: DispatchGate
  ) => Promise<ClaimScope | null>;
  finish: (
    transition: Transition,
    signal?: AbortSignal,
    canDispatch?: DispatchGate
  ) => Promise<FinishResult>;
};
type Scheduler = {
  claim: (
    env: z.infer<typeof environment>,
    signal?: AbortSignal,
    canDispatch?: DispatchGate
  ) => Promise<Work | { kind: 'idle' | 'unavailable' | 'interrupted' }>;
};
type Operation =
  | { p_environment: Claim['environment'] }
  | { p_claim: Claim; p_transition: Transition }
  | { scopeClaim: Claim };

const interrupted = Symbol('interrupted before dispatch');

function buildRequest(
  args: Operation,
  iat: number,
  allowed: DispatchGate,
  guardedFetch: typeof fetch
) {
  if ('scopeClaim' in args) {
    const claim = args.scopeClaim;
    const token = signScopedSupabaseJwt({
      aud: 'authenticated',
      role: 'jumia_preflight_worker',
      jumia_preflight_context: 'resolve-claim-scope',
      jumia_preflight_environment: claim.environment,
      jumia_preflight_claim_token: claim.claimToken,
      iat,
      exp: iat + JWT_SECONDS,
      jti: randomUUID(),
    });
    if (!allowed()) return undefined;
    const client = createScopedClient(token, guardedFetch);
    return client.rpc('resolve_jumia_preflight_claim_scope', {
      p_claim: claim,
    });
  }
  const token = signScopedSupabaseJwt({
    aud: 'authenticated',
    role: 'jumia_preflight_worker',
    jumia_preflight_context: 'server-duplicate-preflight',
    iat,
    exp: iat + JWT_SECONDS,
    jti: randomUUID(),
  });
  if (!allowed()) return undefined;
  const client = createScopedClient(token, guardedFetch);
  return 'p_claim' in args
    ? client.rpc('finish_jumia_export_preflight', args)
    : client.rpc('claim_jumia_export_preflight', args);
}

// Undefined is always failure. Only a successful SQL null means no work.
async function dispatch(
  args: Operation,
  caller?: AbortSignal,
  canDispatch?: DispatchGate
): Promise<unknown> {
  let refused = false;
  let attempted = false;
  try {
    const started = performance.now();
    const expires = started + RPC_TIMEOUT_MS;
    const timeout = AbortSignal.timeout(RPC_TIMEOUT_MS);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    const live = () => {
      const now = performance.now();
      return !signal.aborted && now >= started && now < expires;
    };
    const allowed = () => {
      if (refused) return false;
      if (canDispatch) {
        try {
          refused = !live() || canDispatch() !== true || !live();
        } catch {
          refused = true;
        }
      }
      return !refused && live();
    };
    if (!allowed()) return refused ? interrupted : undefined;
    const iat = Math.floor(Date.now() / 1000);
    if (
      !Number.isSafeInteger(iat) ||
      iat <= 0 ||
      iat + JWT_SECONDS > 99999999999
    )
      return undefined;
    const path =
      'scopeClaim' in args
        ? 'rest/v1/rpc/resolve_jumia_preflight_claim_scope'
        : 'p_claim' in args
          ? 'rest/v1/rpc/finish_jumia_export_preflight'
          : 'rest/v1/rpc/claim_jumia_export_preflight';
    const target = new URL(path, getSupabaseUrl().trim().replace(/\/?$/, '/'))
      .href;
    // Always fence lazy SDK auth and bypass fetch's implicit 421 replay.
    const guardedFetch: typeof globalThis.fetch = async (input, init) => {
      const body = init?.body;
      if (
        attempted ||
        input !== target ||
        init?.method !== 'POST' ||
        typeof body !== 'string' ||
        !allowed() ||
        !(Date.now() < (iat + JWT_SECONDS) * 1000)
      ) {
        throw new DOMException('Request not dispatched', 'AbortError');
      }
      attempted = true;
      const response = await sendJumiaSingleHttpsAttempt(target, {
        method: 'POST',
        headers: init.headers,
        body,
        signal,
        redirect: 'error',
        cache: 'no-store',
      });
      return proofRpcResult.checkedResponse(response, signal, () =>
        allowed() ? Math.max(0, expires - performance.now()) : 0
      );
    };
    const builder = buildRequest(args, iat, allowed, guardedFetch);
    if (!builder) return refused ? interrupted : undefined;
    const request = builder.retry(false).abortSignal(signal);
    let onAbort: () => void = () => undefined;
    const aborted = new Promise<undefined>((resolve) => {
      onAbort = () => resolve(undefined);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      if (!allowed()) return refused ? interrupted : undefined;
      const execution = request.then((response) => response);
      const reply = await Promise.race([execution, aborted]);
      const current = allowed();
      // Abort can win while SDK auth is pending. The guarded fetch will
      // still refuse when auth resumes, so no dispatch is possible.
      if (canDispatch && !attempted && (refused || signal.aborted))
        return interrupted;
      if (!current || reply?.status !== 200 || reply.error !== null)
        return undefined;
      return reply.data;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  } catch {
    return !attempted && refused ? interrupted : undefined;
  }
}

function bind(claim: Claim): Work {
  let used = false;
  let resolved = false;
  return {
    kind: 'claimed',
    claim,
    async resolveScope(signal, canDispatch) {
      if (resolved || used) return null;
      resolved = true;
      try {
        const scope = await dispatch(
          { scopeClaim: claim },
          signal,
          canDispatch
        );
        return used ? null : (claimScopeSchema.safeParse(scope).data ?? null);
      } catch {
        return null;
      }
    },
    async finish(input, signal, canDispatch) {
      // Consume before parsing or awaiting: lost acknowledgements must not replay.
      if (used) return 'used';
      used = true;
      try {
        const transition = transitionSchema.parse(input);
        const { tokenHistory } = claim.checkpoint;
        if (
          transition.kind === 'continue' &&
          (tokenHistory.length >= PAGE_CAP - 1 ||
            tokenHistory.includes(transition.nextCursor))
        )
          return 'invalid';
        if (transition.kind === 'reset' && !tokenHistory.length)
          return 'invalid';
        const result = await dispatch(
          { p_claim: claim, p_transition: transition },
          signal,
          canDispatch
        );
        if (result === interrupted) return 'interrupted';
        if (result === true) return 'applied';
        return result === false ? 'stale' : 'indeterminate';
      } catch {
        return 'invalid';
      }
    },
  };
}
export function createJumiaPreflightSchedulerClient(
  headers: Headers
): Scheduler | null {
  try {
    const secret = getCronSecret();
    if (!secret?.trim() || !hasValidCronSecret(headers, secret)) return null;
  } catch {
    return null;
  }
  return {
    async claim(env, signal, canDispatch) {
      if (!environment.safeParse(env).success) return { kind: 'unavailable' };
      const data = await dispatch({ p_environment: env }, signal, canDispatch);
      if (data === interrupted) return { kind: 'interrupted' };
      if (data === null) return { kind: 'idle' };
      try {
        const claim = claimSchema.parse(data);
        return claim.environment === env
          ? bind(claim)
          : { kind: 'unavailable' };
      } catch {
        return { kind: 'unavailable' };
      }
    },
  };
}
