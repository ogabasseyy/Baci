import { type NextRequest, NextResponse } from 'next/server';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  processRefund,
  refundInput,
  refundList,
} from '@/lib/piggyvest/bank-refund';
import { verifyGoalPin } from '@/lib/piggyvest/goal-pin-verify';
import { createPrimaryWalletExecutor } from '@/lib/piggyvest/primary-wallet-executor';
import { resolvePrimaryWalletIdentity } from '@/lib/piggyvest/primary-wallet-identity';
import {
  readPrimaryWalletRuntime,
  readPrimaryWalletRuntimeDrain,
} from '@/lib/piggyvest/primary-wallet-runtime';
import { PRIMARY_WALLET_STATEMENTS } from '@/lib/piggyvest/primary-wallet-statements';
import { refundConfig } from '@/lib/piggyvest/refund-account';
import { checkRateLimit } from '@/lib/rate-limit';
import { deriveWalletPinIdempotencyDigest } from '@/lib/wallet-pin/wallet-pin-kdf';
import { walletResultRow } from '@/schemas/refund-account';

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
    if (
      !runtime ||
      !config ||
      config.environment !== 'staging' ||
      config.merchantId !== OGABASSEY_MERCHANT_ID
    )
      return reply({ state: 'disabled' }, submit ? 403 : 200);
    const canDispatch = Boolean(
      active &&
        process.env.PIGGYVEST_BANK_REFUNDS === 'test' &&
        refundConfig(config.environment)
    );
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase)
      return reply({ state: 'disabled' }, 401);
    if (submit) {
      if (!(await checkCsrfProtection(request)).valid)
        return reply({ state: 'disabled' }, 403);
      if (!(await checkRateLimit(request)).allowed)
        return reply({ state: 'blocked' }, 429);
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
      const { rows } = await execute(PRIMARY_WALLET_STATEMENTS.bankRefund, [
        JSON.stringify(scope),
        JSON.stringify(cmd),
      ]);
      return walletResultRow.parse(rows[0]).result;
    }
    if (!submit) {
      const { items } = refundList.parse(await store({ action: 'list' }));
      return reply({
        items: canDispatch
          ? items
          : items.filter((item) =>
              ['processing', 'paid', 'failed'].includes(item.state)
            ),
      });
    }
    const parsed = refundInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) return reply({ state: 'invalid' }, 400);
    if (!canDispatch && parsed.data.action !== 'check')
      return reply({ state: 'disabled' }, 403);
    const supabase = auth.supabase;
    return reply(
      await processRefund(
        {
          scope,
          store,
          token: runtime.providerToken,
          secret: config.fingerprintKey,
          proof: async (pin, id, amountKobo) => {
            const result = await verifyGoalPin({
              rpc: (name, args) => supabase.rpc(name, args),
              userId: scope.userId,
              merchantId: scope.merchantId,
              pin,
              now: Date.now,
              binding: {
                purpose: 'bank_refund',
                amountKobo,
                idempotencyKeySha256: deriveWalletPinIdempotencyDigest(
                  `refund:${id}`
                ),
              },
            });
            return result.status === 'verified' ? result.proof : null;
          },
        },
        parsed.data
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
