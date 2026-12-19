import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { createClient } from '@/lib/supabase/server';
import { readWalletSpendableBreakdown } from '@/lib/wallet/wallet-spendable-breakdown';
import {
  getTransactions,
  getWalletData,
  type PendingSettlement,
  type Transaction,
  type WalletData,
} from './actions';
import { CommissionPayouts } from './commission-payouts';
import WalletClient from './wallet-client';

export const metadata: Metadata = {
  title: 'Wallet | Dashboard',
  description: 'Manage your earnings and withdrawals',
};

export default async function WalletPage() {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/auth/login');
  }

  const { data: merchant, error: merchantError } = await supabase
    .from('merchants')
    .select('id, payout_currency')
    .eq('user_id', user.id)
    .single();

  // PGRST116 = no rows found, which is expected for new users
  if (merchantError && merchantError.code !== 'PGRST116') {
    console.error('Failed to fetch merchant:', merchantError);
    throw new Error('Failed to load merchant data');
  }

  if (!merchant) {
    redirect('/onboarding');
  }

  // Fetch data in parallel
  let walletData: {
    wallet: WalletData;
    pendingSettlements: PendingSettlement[];
  } | null;
  let transactions: Transaction[];
  let spendable: Awaited<ReturnType<typeof readWalletSpendableBreakdown>>;

  try {
    // The spendable read never throws (it fails closed to ok:false), so a
    // failure there hides the cards without failing the wallet page.
    [walletData, transactions, spendable] = await Promise.all([
      getWalletData(merchant.id),
      getTransactions(merchant.id),
      readWalletSpendableBreakdown(supabase, merchant.id),
    ]);
  } catch (error) {
    console.error('Failed to fetch wallet data:', error);
    throw new Error('Failed to load wallet data');
  }

  const wallet = (
    <WalletClient
      wallet={walletData?.wallet || null}
      pendingSettlements={walletData?.pendingSettlements || []}
      transactions={transactions}
      merchantId={merchant.id}
      payoutCurrency={merchant.payout_currency || 'NGN'}
      spendable={
        spendable.ok
          ? {
              spendableBalance: spendable.spendableBalance,
              settledToBankTotal: spendable.settledToBankTotal,
              pendingReconciliationTotal: spendable.pendingReconciliationTotal,
            }
          : null
      }
    />
  );
  if (merchant.id !== OGABASSEY_MERCHANT_ID) return wallet;
  return (
    <>
      <CommissionPayouts />
      {wallet}
    </>
  );
}
