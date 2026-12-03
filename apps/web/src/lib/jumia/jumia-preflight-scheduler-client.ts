import 'server-only';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getCronSecret } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createScopedClient } from '@/lib/supabase/scoped';
import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import { advanceSellerSkuLookup } from './advance-seller-sku-lookup';

const environment = z.enum(['staging', 'production']);
const PAGE_CAP = 32;
const RPC_TIMEOUT_MS = 5000;
const JWT_SECONDS = 15;
function exactText(bytes: number) {
  return z
    .string()
    .max(bytes)
    .refine(
      (value) =>
        value.trim().length > 0 &&
        !value.includes('\0') &&
        Buffer.byteLength(value) <= bytes &&
        Buffer.from(value).toString() === value
    );
}
const id = z.guid();
const checkpoint = z
  .strictObject({
    scope: z
      .strictObject({
        bindingId: id,
        shopId: exactText(2048),
        sellerSku: exactText(512),
      })
      .readonly(),
    pageCap: z.literal(PAGE_CAP),
    successfulPages: z.int().min(0).lt(PAGE_CAP),
    expectedCursor: jumiaPreflightCursorSchema.nullable(),
    tokenHistory: z
      .array(jumiaPreflightCursorSchema)
      .max(PAGE_CAP - 1)
      .readonly(),
  })
  .refine(
    (value) =>
      advanceSellerSkuLookup({
        kind: 'defer',
        scope: value.scope,
        checkpoint: value,
      }).status === 'pending'
  )
  .readonly();
const claimSchema = z
  .strictObject({
    merchantId: id,
    integrationId: id,
    authorizationId: id,
    batchId: id,
    itemId: id,
    environment,
    businessClientCode: exactText(2048),
    claimToken: id,
    generation: z.int().positive(),
    deadline: z.iso
      .datetime({ offset: true })
      .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?\+00:00$/),
    checkpoint,
  })
  .readonly();
const transitionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('continue'),
    nextCursor: jumiaPreflightCursorSchema,
  }),
  z.strictObject({
    kind: z.enum(['retry', 'defer']),
    delaySeconds: z.int().min(1).max(86400),
  }),
  z.strictObject({ kind: z.enum(['absent', 'collision', 'blocked', 'reset']) }),
]);
type Claim = z.infer<typeof claimSchema>;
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
  | { p_claim: Claim; p_transition: Transition };

const interrupted = Symbol('interrupted before dispatch');

// Undefined is always failure. Only a successful SQL null means no work.
async function dispatch(
  args: Operation,
  caller?: AbortSignal,
  canDispatch?: DispatchGate
): Promise<unknown> {
  let refused = false;
  try {
    const timeout = AbortSignal.timeout(RPC_TIMEOUT_MS);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    const allowed = () => {
      if (refused) return false;
      if (canDispatch) {
        try {
          refused = signal.aborted || canDispatch() !== true;
        } catch {
          refused = true;
        }
      }
      return !signal.aborted && !refused;
    };
    if (!allowed()) return refused ? interrupted : undefined;
    const iat = Math.floor(Date.now() / 1000);
    if (
      !Number.isSafeInteger(iat) ||
      iat <= 0 ||
      iat + JWT_SECONDS > 99999999999
    )
      return undefined;
    const token = signScopedSupabaseJwt({
      aud: 'authenticated',
      role: 'jumia_preflight_worker',
      jumia_preflight_context: 'server-duplicate-preflight',
      iat,
      exp: iat + JWT_SECONDS,
      jti: randomUUID(),
    });
    if (!allowed()) return refused ? interrupted : undefined;

    // The SDK's lazy builder serializes the request and awaits auth after
    // query preparation. Fence its underlying fetch too, at the wire boundary.
    let attempted = false;
    const guardedFetch: typeof globalThis.fetch = (input, init) => {
      if (attempted || !allowed()) {
        throw new DOMException('Request not dispatched', 'AbortError');
      }
      attempted = true;
      return globalThis.fetch(input, init);
    };
    const client = canDispatch
      ? createScopedClient(token, guardedFetch)
      : createScopedClient(token);
    const request = (
      'p_claim' in args
        ? client.rpc('finish_jumia_export_preflight', args)
        : client.rpc('claim_jumia_export_preflight', args)
    )
      .retry(false)
      .abortSignal(signal);
    let onAbort: () => void = () => undefined;
    const aborted = new Promise<undefined>((resolve) => {
      onAbort = () => resolve(undefined);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      if (!allowed()) return refused ? interrupted : undefined;
      const execution = request.then((response) => response);
      const reply = await Promise.race([execution, aborted]);
      // Abort can win while SDK auth is pending. The guarded fetch will
      // still refuse when auth resumes, so no dispatch is possible.
      if (canDispatch && !attempted && (refused || signal.aborted))
        return interrupted;
      if (signal.aborted || reply?.status !== 200 || reply.error !== null)
        return undefined;
      return reply.data;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  } catch {
    return refused ? interrupted : undefined;
  }
}

function bind(claim: Claim): Work {
  let used = false;
  return {
    kind: 'claimed',
    claim,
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
