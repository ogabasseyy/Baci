import { commissionQueue } from '@baci/shared/schemas';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { getBanks } from '@/lib/paystack';
import {
  commissionInput,
  destinationKey,
  processCommission,
} from '@/lib/piggyvest/commission-payout';
import { createPrimaryWalletExecutor } from '@/lib/piggyvest/primary-wallet-executor';
import {
  readPrimaryWalletRuntime,
  readPrimaryWalletRuntimeDrain,
} from '@/lib/piggyvest/primary-wallet-runtime';
import { PRIMARY_WALLET_STATEMENTS } from '@/lib/piggyvest/primary-wallet-statements';
import { refundConfig } from '@/lib/piggyvest/refund-account';
import { checkRateLimit } from '@/lib/rate-limit';

function reply(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
async function handle(req: NextRequest, submit: boolean) {
  try {
    const auth = await authenticateApiRequest(req);
    if (auth.error || !auth.user || !auth.supabase)
      return reply({ state: 'unauthorized' }, 401);
    if (submit && !(await checkCsrfProtection(req)).valid)
      return reply({ state: 'blocked' }, 403);
    const owner = await getMerchantForApiRequest(auth.supabase, auth.user.id);
    if (
      !owner?.staffAccess.isOwner ||
      owner.merchantId !== OGABASSEY_MERCHANT_ID
    )
      return reply({ state: 'blocked' }, 403);
    if (submit && !(await checkRateLimit(req)).allowed)
      return reply({ state: 'blocked' }, 429);
    const active = readPrimaryWalletRuntime();
    const runtime = active ?? readPrimaryWalletRuntimeDrain();
    if (!runtime || runtime.onboarding.merchantId !== owner.merchantId)
      return reply({ state: 'disabled' }, 503);
    const {
      merchantId,
      integrationId,
      businessId,
      environment,
      fingerprintKey,
    } = runtime.onboarding;
    const scope = {
      merchantId,
      integrationId,
      businessId,
      environment,
      userId: auth.user.id,
    };
    const key = destinationKey();
    const mode = environment === 'production' ? 'live' : 'test';
    const expenseId =
      process.env.PIGGYVEST_COMMISSION_EXPENSE_WALLET_ID?.trim() || null;
    const source =
      active &&
      expenseId &&
      expenseId !== process.env.PIGGYVEST_COMMISSION_WALLET_ID?.trim() &&
      key &&
      process.env.PIGGYVEST_COMMISSION_PAYOUTS === mode &&
      refundConfig(environment)
        ? process.env.PIGGYVEST_COMMISSION_WALLET_ID?.trim() || null
        : null;
    const execute = createPrimaryWalletExecutor(runtime);
    async function store(cmd: Record<string, string>) {
      const { rows } = await execute(
        PRIMARY_WALLET_STATEMENTS.commissionAdmin,
        [JSON.stringify(scope), JSON.stringify(cmd)]
      );
      return z.object({ result: z.unknown() }).parse(rows[0]).result;
    }
    if (!submit) {
      const data = z
        .object({ items: z.array(z.unknown()) })
        .parse(await store({ action: 'list' }));
      const queue = commissionQueue.parse({
        items: data.items,
        enabled: Boolean(source),
      });
      const banks = queue.items.some((i) => i.tail)
        ? await getBanks().catch(() => [])
        : [];
      for (const item of queue.items)
        if (item.bank)
          item.bank =
            banks.find((b) => b.code === item.bank)?.name ??
            `Bank ${item.bank}`;
      return reply(queue);
    }
    const input = commissionInput.safeParse(await req.json().catch(() => null));
    if (!input.success) return reply({ state: 'invalid' }, 400);
    if (input.data.action === 'approve' && !source)
      return reply({ state: 'blocked' }, 409);
    const state = await processCommission(
      {
        scope,
        store,
        key,
        source,
        expenseId,
        secret: fingerprintKey,
        token: runtime.providerToken,
      },
      input.data
    );
    return reply({ state }, state === 'blocked' ? 409 : 200);
  } catch {
    return reply({ state: 'unconfirmed' }, 503);
  }
}
export function GET(req: NextRequest) {
  return handle(req, false);
}
export function POST(req: NextRequest) {
  return handle(req, true);
}
