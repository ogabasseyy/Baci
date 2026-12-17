import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getBanks } from '@/lib/paystack';
import {
  PiggyvestApiError,
  type PiggyvestClientConfig,
  piggyvestRequest,
} from './client';
import type { PrimaryWalletIntentScope } from './primary-wallet-onboarding.types';
import { getPrimaryWalletProviderOrigin } from './primary-wallet-provider-origin';
import { refundAccountDigest } from './refund-account';
import {
  listBanks,
  type PiggyvestBank,
  queryTransactionStatus,
  resolveAccountName,
  transferToBank,
} from './transfers';

// Require explicit business ownership. A missing customer field is not proof.
const payoutWallet = z.object({
  id: z.string(),
  business_id: z.string().min(1),
  branch_id: z.string().min(1),
  api_customer_id: z.null(),
  currency: z.literal('NGN'),
  status: z.literal('active'),
  type: z.enum(['api', 'expense']),
  balance: z.int().nonnegative(),
  is_frozen: z.literal(false),
  has_an_active_lien: z.literal(false),
});
function readPayoutWallet(config: PiggyvestClientConfig, walletId: string) {
  return piggyvestRequest(
    config,
    payoutWallet,
    `/api/v1/wallet/${encodeURIComponent(walletId)}`
  ).catch(() => null);
}

// Cross-provider alias confirmed in sandbox. Require both the Paystack
// code and canonical name, and refuse ambiguous bank lists.
export function commissionBank(
  verified: PiggyvestBank,
  banks: PiggyvestBank[]
) {
  const name = verified.name.trim().toLowerCase();
  const gt = verified.code === '058' && name === 'guaranty trust bank';
  const candidates = banks.filter((b) => {
    const candidate = b.name.trim().toLowerCase();
    return candidate === name || (gt && candidate === 'gt bank');
  });
  return candidates.length === 1 ? candidates[0] : undefined;
}
const amount = z.int().positive();
const id = z.uuid().lowercase();
export const commissionInput = z.union([
  z.strictObject({ action: z.literal('approve'), id, amount }),
  z.strictObject({ action: z.enum(['reject', 'check']), id }),
]);
export function destinationKey() {
  const value = process.env.COMMISSION_DESTINATION_KEY;
  return value && /^[0-9a-f]{64}$/i.test(value)
    ? Buffer.from(value, 'hex')
    : null;
}
export function sealDestination(key: Buffer, digest: string, account: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(digest));
  const data = Buffer.concat([cipher.update(account, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
function openDestination(key: Buffer, digest: string, sealed: string) {
  const raw = Buffer.from(sealed, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  cipher.setAAD(Buffer.from(digest));
  cipher.setAuthTag(raw.subarray(12, 28));
  return z
    .string()
    .regex(/^\d{10}$/)
    .parse(
      Buffer.concat([
        cipher.update(raw.subarray(28)),
        cipher.final(),
      ]).toString()
    );
}

const base = z.object({
  amount,
  bank: z.string().min(1),
  customerId: z.string().min(1),
  digest: z.string(),
});
const processing = base.extend({
  state: z.literal('processing'),
  source: z.string().min(1),
  bankName: z.string().min(1),
});
const requested = base.extend({
  state: z.literal('requested'),
  sealed: z.string().min(1),
});
type Context = {
  scope: Omit<PrimaryWalletIntentScope, 'customerId'>;
  secret: string;
  token: string;
  source: string | null;
  expenseId: string | null;
  key: Buffer | null;
  store: (cmd: Record<string, string>) => Promise<unknown>;
};
export async function processCommission(
  { scope, secret, token, source, expenseId, key, store }: Context,
  input: z.infer<typeof commissionInput>
) {
  const { id, action } = input;
  async function transition(step: string, extra: Record<string, string> = {}) {
    return z
      .object({ state: z.string() })
      .parse(await store({ action: step, id, ...extra })).state;
  }
  if (action === 'reject') return transition('reject');
  const row = await store({ action: 'read', id });
  const config = {
    token,
    baseUrl: getPrimaryWalletProviderOrigin(scope.environment),
  };
  const reference = `commission-${id}`;
  function matches(r: z.infer<typeof base>, number: string) {
    return (
      refundAccountDigest(
        secret,
        { ...scope, customerId: r.customerId },
        r.bank,
        number
      ) === r.digest
    );
  }
  if (input.action === 'check') {
    const parsed = processing.safeParse(row);
    if (!parsed.success) return 'blocked';
    const r = parsed.data;
    const result = await queryTransactionStatus(config, {
      reference,
      walletId: r.source,
    }).catch(() => null);
    if (
      !result ||
      !('recipient' in result) ||
      result.status === 'pending' ||
      result.amount !== r.amount ||
      result.reference !== reference ||
      result.bank !== r.bankName ||
      !matches(r, result.recipient)
    )
      return 'processing';
    return transition(result.status === 'success' ? 'paid' : 'failed');
  }
  const parsed = requested.safeParse(row);
  if (
    !source ||
    !expenseId ||
    expenseId === source ||
    !key ||
    !parsed.success ||
    input.action !== 'approve' ||
    parsed.data.amount !== input.amount
  )
    return 'blocked';
  const r = parsed.data;
  const accountNumber = openDestination(key, r.digest, r.sealed);
  if (!matches(r, accountNumber)) return 'blocked';
  const [wallet, expense] = await Promise.all([
    readPayoutWallet(config, source),
    readPayoutWallet(config, expenseId),
  ]);
  if (
    !wallet ||
    wallet.id !== source ||
    wallet.type !== 'api' ||
    wallet.business_id !== scope.businessId ||
    wallet.balance < r.amount
  )
    return 'source_unavailable';
  // PiggyVest selects the fee payer. Never subtract an estimated fee from
  // the commission or use the sandbox funding endpoint for a real payout.
  if (
    !expense ||
    expense.id !== expenseId ||
    expense.type !== 'expense' ||
    expense.business_id !== scope.businessId ||
    expense.branch_id !== wallet.branch_id ||
    expense.balance === 0
  )
    return 'expense_unavailable';
  // The verified bank is a Paystack code. Never use it directly with PiggyVest.
  const verified = (await getBanks()).filter((b) => b.code === r.bank);
  if (verified.length !== 1) return 'blocked';
  const bank = commissionBank(verified[0], await listBanks(config));
  if (!bank) return 'blocked';
  await resolveAccountName(config, { bankCode: bank.code, accountNumber });
  const state = await transition('claim', {
    source,
    bankName: bank.name,
    digest: r.digest,
    amount: String(r.amount),
  });
  if (state !== 'claimed') return 'blocked';
  // From here onward even an uncertain HTTP result is lookup-only.
  try {
    await transferToBank(config, {
      reference,
      sourceWalletId: source,
      amountKobo: r.amount,
      accountNumber,
      bankCode: bank.code,
      narration: 'Share and Earn commission',
    });
  } catch (error) {
    // An explicit HTTP 400 refusal is different from a lost response or
    // an unindexed reference. Failed batches stay locked for reconciliation.
    if (
      error instanceof PiggyvestApiError &&
      error.status === 400 &&
      error.declined
    ) {
      return transition('failed');
    }
  }
  return 'processing';
}
