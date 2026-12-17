import 'server-only';
import { bankRefundStatus as status } from '@baci/shared/schemas';
import { getBanks } from '@/lib/paystack';

export { bankRefundItems as refundList } from '@baci/shared/schemas';

import { z } from 'zod';
import type { PrimaryWalletIntentScope } from './primary-wallet-onboarding.types';
import { getPrimaryWalletProviderOrigin } from './primary-wallet-provider-origin';
import { refundAccountDigest } from './refund-account';
import {
  listBanks,
  queryTransactionStatus,
  resolveAccountName,
  transferToBank,
} from './transfers';
import { retrievePiggyvestWallet } from './wallets';

const id = z.uuid().lowercase();
export const refundInput = z.union([
  z.strictObject({ action: z.enum(['request', 'check']), id }),
  z.strictObject({
    action: z.literal('confirm'),
    id,
    account: z.string().regex(/^\d{10}$/),
    pin: z.string().regex(/^\d{4,6}$/),
  }),
]);
const amount = z.int().positive();

const details = z.object({
  state: z.enum(['approved', 'processing']),
  amount,
  bank: z.string(),
  bankCode: z.string(),
  bankName: z.string().nullable(),
  digest: z.string(),
  customer: z.string(),
  wallet: z.string(),
});
type Dependencies = {
  scope: PrimaryWalletIntentScope;
  secret: string;
  token: string;
  store: (cmd: Record<string, string>) => Promise<unknown>;
  proof: (pin: string, id: string, amount: number) => Promise<string | null>;
};
export async function processRefund(
  { scope, secret, token, store, proof }: Dependencies,
  input: z.infer<typeof refundInput>
) {
  const blocked = { state: 'blocked' };
  const pending = { state: 'processing' };
  if (scope.environment !== 'staging') return blocked;
  const { id, action } = input;
  if (action === 'request') return status.parse(await store({ action, id }));
  const row = await store({ action: 'read', id });
  const parsed = details.safeParse(row);
  if (!parsed.success) return status.parse(row);
  const r = parsed.data;
  const config = {
    token,
    baseUrl: getPrimaryWalletProviderOrigin(scope.environment),
  };
  const reference = `refund-${id}`;
  const matches = (number: string) =>
    refundAccountDigest(secret, scope, r.bank, number) === r.digest;
  if (r.state === 'processing') {
    const result = await queryTransactionStatus(config, {
      reference,
      walletId: r.wallet,
    }).catch(() => null);
    if (
      !result ||
      !('recipient' in result) ||
      result.reference !== reference ||
      result.amount !== r.amount ||
      result.bank !== r.bankName ||
      !matches(result.recipient) ||
      result.status === 'pending'
    )
      return pending;
    return status.parse(
      await store({
        action: result.status === 'success' ? 'paid' : 'failed',
        id,
      })
    );
  }
  if (input.action !== 'confirm') return status.parse(row);
  if (!matches(input.account)) return blocked;
  const pinProof = await proof(input.pin, id, r.amount);
  if (!pinProof) return blocked;
  const wallet = await retrievePiggyvestWallet(config, r.wallet);
  if (
    wallet.id !== r.wallet ||
    wallet.business_id !== scope.businessId ||
    wallet.api_customer_id !== r.customer ||
    wallet.status !== 'active' ||
    wallet.currency !== 'NGN' ||
    wallet.balance < r.amount
  )
    return blocked;
  const bank = (await listBanks(config)).find((b) => b.code === r.bankCode);
  if (!bank) return blocked;
  // Provider bank codes differ. Fail closed on aliases or ambiguous listings.
  const verifiedBanks = (await getBanks()).filter((b) => b.code === r.bank);
  if (
    verifiedBanks.length !== 1 ||
    verifiedBanks[0]?.name.trim().toLowerCase() !==
      bank.name.trim().toLowerCase()
  )
    return blocked;
  await resolveAccountName(config, {
    bankCode: bank.code,
    accountNumber: input.account,
  });
  const claim = await store({
    action: 'claim',
    id,
    account: r.digest,
    bankCode: bank.code,
    bankName: bank.name,
    proof: pinProof,
  });
  if (!z.object({ state: z.literal('claimed') }).safeParse(claim).success)
    return status.parse(claim);
  // A timeout can follow an accepted POST. Only look up this reference from here.
  await transferToBank(config, {
    reference,
    sourceWalletId: r.wallet,
    amountKobo: r.amount,
    bankCode: bank.code,
    accountNumber: input.account,
    narration: 'Wallet funding refund',
  }).catch(() => undefined);
  return pending;
}
