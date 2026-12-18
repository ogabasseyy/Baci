import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { getBanks } from '@/lib/paystack';
import {
  destinationKey,
  sealDestination,
} from '@/lib/piggyvest/commission-payout';
import { createPrimaryWalletExecutor } from '@/lib/piggyvest/primary-wallet-executor';
import { resolvePrimaryWalletIdentity } from '@/lib/piggyvest/primary-wallet-identity';
import {
  readPrimaryWalletRuntime,
  readPrimaryWalletRuntimeDrain,
} from '@/lib/piggyvest/primary-wallet-runtime';
import { PRIMARY_WALLET_STATEMENTS } from '@/lib/piggyvest/primary-wallet-statements';
import {
  lookupRefundIdentity,
  refundAccountDigest,
  refundConfig,
  startVerification,
  verificationInput,
} from '@/lib/piggyvest/refund-account';
import { checkRateLimit } from '@/lib/rate-limit';

const stateSchema = z.object({
  state: z.enum([
    'available',
    'disabled',
    'pending',
    'verified',
    'failed',
    'claimed',
    'bound',
    'review',
  ]),
  tail: z
    .string()
    .regex(/^\d{3}$/)
    .optional(),
});
function reply(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
async function handle(request: NextRequest, submit: boolean) {
  try {
    const active = readPrimaryWalletRuntime();
    const runtime = active ?? readPrimaryWalletRuntimeDrain();
    const config = runtime?.onboarding;
    const key = active && refundConfig(active.onboarding.environment);
    // The verified account hosts the status controls for in-flight refunds.
    const recoveryRead = !submit && config?.environment === 'staging';
    if (
      !runtime ||
      !config ||
      (!key && !recoveryRead) ||
      config.merchantId !== OGABASSEY_MERCHANT_ID
    )
      return reply({ state: 'disabled' }, submit ? 403 : 200);
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase)
      return reply({ state: 'disabled' }, 401);
    if (submit) {
      if (!(await checkCsrfProtection(request)).valid)
        return reply({ state: 'disabled' }, 403);
      if (!(await checkRateLimit(request)).allowed)
        return reply({ state: 'review' }, 429);
    }
    const identity = await resolvePrimaryWalletIdentity({
      supabase: auth.supabase,
      user: auth.user,
      merchantId: config.merchantId,
      forOnboarding: false,
    });
    if (!identity) return reply({ state: 'disabled' }, submit ? 403 : 200);
    const scope = {
      merchantId: identity.merchantId,
      customerId: identity.customerId,
      userId: identity.userId,
      integrationId: config.integrationId,
      businessId: config.businessId,
      environment: config.environment,
    };
    const execute = createPrimaryWalletExecutor(runtime);
    async function store(cmd: Record<string, string>) {
      const { rows } = await execute(PRIMARY_WALLET_STATEMENTS.refundAccount, [
        JSON.stringify(scope),
        JSON.stringify(cmd),
      ]);
      return z.object({ result: stateSchema }).parse(rows[0]).result;
    }
    const payoutKey = destinationKey();
    async function destination(cmd: Record<string, string>) {
      const { rows } = await execute(
        PRIMARY_WALLET_STATEMENTS.commissionDestination,
        [JSON.stringify(scope), JSON.stringify(cmd)]
      );
      return z
        .object({
          result: z.object({ bank: z.string().optional(), ready: z.boolean() }),
        })
        .parse(rows[0]).result;
    }
    if (!submit) {
      const status = await store({ action: 'read' });
      if (!key)
        return reply(
          status.state === 'verified' ? status : { state: 'disabled' }
        );
      if (status.state === 'verified' && payoutKey) {
        const { ready } = await destination({});
        return reply({ ...status, payoutReady: ready });
      }
      if (status.state !== 'available') return reply(status);
      const banks = (await getBanks()).map(({ code, name }) => ({
        code,
        name,
      }));
      return reply({ ...status, banks });
    }
    if (!key) return reply({ state: 'disabled' }, 403);
    const body = await request.json().catch(() => null);
    const payout = z
      .strictObject({
        action: z.literal('payout'),
        account: z.string().regex(/^\d{10}$/),
      })
      .safeParse(body);
    if (payout.success && payoutKey) {
      const status = await store({ action: 'read' });
      if (status.state !== 'verified') return reply({ state: 'blocked' }, 403);
      const { bank, ready } = await destination({});
      if (!bank || ready) return reply({ ...status, payoutReady: ready });
      const digest = refundAccountDigest(
        config.fingerprintKey,
        scope,
        bank,
        payout.data.account
      );
      const saved = await destination({
        digest,
        sealed: sealDestination(payoutKey, digest, payout.data.account),
      });
      return reply({ ...status, payoutReady: saved.ready });
    }
    const verification = verificationInput.safeParse(body);
    if (!verification.success) return reply({ state: 'invalid' }, 400);
    const status = await store({ action: 'read' });
    if (status.state !== 'available') return reply(status);
    const signup = await lookupRefundIdentity(runtime.providerToken, scope);
    if (!signup) return reply({ state: 'review' });
    return reply(
      await startVerification(
        { scope, key, secret: config.fingerprintKey },
        { ...signup, contactEmail: identity.email },
        verification.data,
        store
      )
    );
  } catch {
    return reply({ state: 'unconfirmed' }, 503);
  }
}
export function GET(request: NextRequest) {
  return handle(request, false);
}
export function POST(request: NextRequest) {
  return handle(request, true);
}
