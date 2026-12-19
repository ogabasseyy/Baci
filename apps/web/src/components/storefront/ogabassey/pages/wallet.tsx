'use client';

import type { StorefrontWallet } from '@baci/shared';
import { CreditCard, History, Loader2, Plus, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { EmptyState } from '../components/empty-state';
import { UsdtWalletFundingPanel } from '../components/UsdtWalletFundingPanel';
import { WalletPageFundingPanel } from '../components/WalletPageFundingPanel';
import { RefundAccount } from './refund-account';
import { RefundRequest, ShareEarn } from './share-earn';

const NGN_CURRENCY_FORMATTER: Intl.NumberFormat = new Intl.NumberFormat(
  'en-NG',
  {
    style: 'currency',
    currency: 'NGN',
  }
);

interface OgabasseyV2WalletProps {
  initialShowFunding?: boolean;
  initialShowUsdtFunding?: boolean;
  initialUsdtAmount?: number;
  initialUsdtReference?: string;
  usdtWalletEnabled?: boolean;
}

export function OgabasseyV2Wallet({
  initialShowFunding = false,
  initialShowUsdtFunding = false,
  initialUsdtAmount,
  initialUsdtReference,
  usdtWalletEnabled = false,
}: OgabasseyV2WalletProps) {
  const {
    customer,
    isAuthenticated,
    isLoading: isAuthLoading,
    updateCustomer,
    user,
  } = useCustomerAuth();
  const { merchant } = useMerchantSafe() || {};

  const [wallet, setWallet] = useState<StorefrontWallet | null>(null);
  const [hasFetchSettled, setHasFetchSettled] = useState(false);
  const [showFunding, setShowFunding] = useState(initialShowFunding);
  const [showUsdtFunding, setShowUsdtFunding] = useState(
    initialShowUsdtFunding && usdtWalletEnabled
  );
  const [refreshToken, setRefreshToken] = useState(0);

  // Signing out (or switching customer/storefront) must drop the previous
  // wallet immediately so a reusable DVA cannot linger for another session.
  const identity =
    isAuthenticated && merchant?.slug
      ? `${user?.id ?? ''}:${merchant.slug}`
      : null;
  const [fetchedIdentity, setFetchedIdentity] = useState<string | null>(null);
  if (identity !== fetchedIdentity) {
    setFetchedIdentity(identity);
    setWallet(null);
    setShowFunding(identity ? initialShowFunding : false);
    setShowUsdtFunding(
      identity ? initialShowUsdtFunding && usdtWalletEnabled : false
    );
    setHasFetchSettled(false);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: customer identity and refreshToken intentionally retrigger this fetch even though the URL only uses the merchant slug.
  useEffect(() => {
    if (!isAuthenticated || !merchant?.slug) {
      return;
    }

    // Abort on identity change so an old wallet response cannot land after reset.
    const abortController = new AbortController();
    // Promise chain instead of try/finally so React Compiler can optimize.
    fetch(`/api/storefront/customer/wallet?merchant=${merchant.slug}`, {
      signal: abortController.signal,
    })
      .then((res) => res.json())
      .then((data: StorefrontWallet) => {
        if (!abortController.signal.aborted) {
          setWallet(data);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name !== 'AbortError') {
          console.error('Failed to fetch wallet', err);
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setHasFetchSettled(true);
        }
      });

    return () => abortController.abort();
  }, [isAuthenticated, merchant?.slug, user?.id, refreshToken]);

  // Derived instead of setState-in-effect: show the spinner while auth is
  // resolving or while the first wallet fetch is in flight.
  const canFetch = isAuthenticated && Boolean(merchant?.slug);
  const loading = isAuthLoading || (canFetch && !hasFetchSettled);

  // A DVA created during a payment attempt is the customer's permanent
  // wallet account number — always display it once it exists. Only the
  // consent/creation flow stays behind the Fund Wallet button.
  const showFundingPanel = showFunding || Boolean(wallet?.fundingAccount);
  const transactions = wallet?.transactions ?? [];

  const handleFundWallet = () => {
    setShowFunding((visible) => !visible);
  };

  const handleAddCard = () => {
    alert('Card management is coming soon.');
  };

  if (loading) {
    return (
      <div className="ogabassey-wallet min-h-screen bg-gray-50 flex items-center justify-center">
        <h1 id="wallet-page-title" className="sr-only">
          Wallet
        </h1>
        <Loader2 className="animate-spin text-gray-400" size={32} />
      </div>
    );
  }

  return (
    <div className="ogabassey-wallet min-h-screen bg-gray-50 pb-24 md:pb-12 pt-4 md:pt-8 flex flex-col">
      <div className="wallet-content mx-auto px-4 md:px-6 w-full flex-1 flex flex-col">
        <h1 id="wallet-page-title" className="wallet-heading text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2 shrink-0">
          <Wallet className="text-red-600" />
          Wallet
        </h1>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left Column: Balance & Actions */}
          <div className="lg:col-span-5 space-y-6">
            {/* Balance Card */}
            <div className="wallet-balance rounded-3xl p-6 md:p-8 text-white">
              <div className="relative z-10">
                <p className="wallet-balance-label text-sm font-medium mb-2">
                  Total Balance
                </p>
                <div className="wallet-balance-amount text-4xl md:text-5xl font-bold mb-6">
                  {wallet
                    ? NGN_CURRENCY_FORMATTER.format(wallet.balance)
                    : '₦0.00'}
                </div>

                <div className={usdtWalletEnabled ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3'}>
                  <button
                    type="button"
                    onClick={handleFundWallet}
                    className="wallet-fund w-full text-white font-bold py-3.5 px-4 rounded-xl flex items-center justify-center gap-2"
                  >
                    <Plus size={20} /> Fund Wallet
                  </button>
                  {usdtWalletEnabled ? (
                    <button
                      className="w-full rounded-xl border border-white/30 px-4 py-3.5 font-bold text-white transition-colors hover:bg-white/10"
                      onClick={() => setShowUsdtFunding((visible) => !visible)}
                      type="button"
                    >
                      Fund USDT
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {showFundingPanel ? (
              <div className="wallet-funding">
                <WalletPageFundingPanel
                  customerId={customer?.id}
                  customerPhone={customer?.phone ?? null}
                  merchantSlug={merchant?.slug}
                  onRefresh={() => setRefreshToken((token) => token + 1)}
                  onUpdateCustomerPhone={async (phone) =>
                    updateCustomer({ phone })
                  }
                  setWallet={setWallet}
                  wallet={wallet}
                />
              </div>
            ) : null}

            {merchant?.slug === 'ogabassey' && merchant.id && identity && (
              <>
                <ShareEarn key={identity} merchant={merchant.id} />
                <RefundRequest key={`refund-${identity}`} merchant={merchant.id} />
                <RefundAccount key={`account-${identity}`} />
              </>
            )}
            {usdtWalletEnabled && showUsdtFunding ? (
              <UsdtWalletFundingPanel
                balance={wallet?.balances?.USDT ?? 0}
                customerName={
                  [customer?.first_name, customer?.last_name]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                customerPhone={customer?.phone ?? undefined}
                initialAmount={initialUsdtAmount}
                initialReference={initialUsdtReference}
                merchantSlug={merchant?.slug ?? ''}
                onFunded={() => setRefreshToken((token) => token + 1)}
              />
            ) : null}

            {/* Quick Actions / Info */}
            <div className="wallet-panel oga-ticket-card bg-white rounded-2xl p-6 border border-gray-100">
              <h2 className="font-bold text-gray-900 mb-4 flex items-center gap-2">
                <CreditCard size={18} className="text-gray-400" />
                Saved Cards
              </h2>
              <button
                type="button"
                onClick={handleAddCard}
                className="flex w-full flex-col items-center justify-center py-8 text-center bg-gray-50 rounded-xl border border-dashed border-gray-200 cursor-pointer hover:bg-gray-100 transition-colors"
              >
                <div className="size-12 bg-white rounded-full flex items-center justify-center shadow-sm mb-3">
                  <Plus size={24} className="text-gray-400" />
                </div>
                <p className="text-sm font-medium text-gray-600">
                  Add a new card
                </p>
                <p className="text-xs text-gray-400 mt-1">
                  For faster checkout
                </p>
              </button>
            </div>
          </div>

          {/* Right Column: Transaction History */}
          <div className="lg:col-span-7 min-w-0">
            <div className="wallet-panel oga-ticket-card bg-white rounded-2xl border border-gray-100 flex flex-col min-h-64 overflow-hidden">
              <div className="p-6 border-b border-gray-100 oga-ticket-divider flex items-center justify-between">
                <h2 className="font-bold text-gray-900 flex items-center gap-2">
                  <History size={18} className="text-gray-400" />
                  Recent Transactions
                </h2>
                {/* Disabled verified view-all for now */}
              </div>

              <div className="flex-1 flex flex-col">
                {transactions.length > 0 ? (
                  <div className="p-2 space-y-1">
                    {transactions.map((tx) => {
                      const addsToBalance =
                        tx.type === 'credit' || tx.type === 'refund';
                      return (
                      <div
                        key={tx.id}
                        className="wallet-transaction flex items-center justify-between gap-3 p-4 rounded-lg"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center ${addsToBalance ? 'bg-green-100 text-green-600' : 'bg-red-100 text-red-600'}`}
                          >
                            {addsToBalance ? (
                              <Plus size={18} />
                            ) : (
                              <History size={18} />
                            )}
                          </div>
                          <div>
                            <p className="font-medium text-gray-900 text-sm break-words">
                              {tx.description || 'Transaction'}
                            </p>
                            <p className="text-xs text-gray-500">
                              {new Date(tx.created_at).toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 font-bold text-sm tabular-nums ${addsToBalance ? 'text-green-600' : 'text-gray-900'}`}
                        >
                          {addsToBalance ? '+' : '-'}{' '}
                          {NGN_CURRENCY_FORMATTER.format(tx.amount)}
                        </span>
                      </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex-1 flex items-center justify-center">
                    <EmptyState
                      variant="wallet"
                      title="No transactions yet"
                      description="Your recent wallet top-ups and purchases will appear here."
                      compact={true}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
