'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import { runPilotWalletAction } from './pilot-wallet-action';

export function PilotWalletForm({
  productId,
  reviewOnly = false,
  retail = false,
}: {
  productId: string;
  reviewOnly?: boolean;
  retail?: boolean;
}) {
  const [state, action, pending] = useActionState(runPilotWalletAction, {
    status: 'idle',
  });
  const basePath = useMerchantSafe()?.basePath || '';

  if (state.status === 'confirmed' || state.status === 'refunded') {
    return (
      <p role="status">
        {state.status === 'refunded'
          ? 'This order was refunded to your wallet.'
          : 'Wallet payment recorded.'}{' '}
        Order reference: {state.orderId}.{' '}
        <Link href={asRoute(`${basePath}/gift-cards/orders/${state.orderId}`)}>
          View gift card order
        </Link>
      </p>
    );
  }

  return (
    <form
      action={action}
      className="space-y-4 rounded-xl border border-current/15 p-5"
    >
      <h2 className="font-semibold">
        {reviewOnly
          ? 'Review your Ogabassey wallet payment'
          : 'Pay with your Ogabassey wallet'}
      </h2>
      <input type="hidden" name="productId" value={productId} />
      {retail && <input type="hidden" name="checkoutScope" value="retail" />}
      {(state.status === 'quote' || state.status === 'review') && (
        <p role="status" className="text-2xl font-bold tabular-nums">
          {new Intl.NumberFormat('en-NG', {
            style: 'currency',
            currency: 'NGN',
          }).format(state.totalKobo / 100)}
        </p>
      )}
      {state.status === 'review' && (
        <>
          <p>Wallet payment is awaiting approval. No payment is due.</p>
          <button
            type="button"
            disabled
            className="min-h-11 rounded-lg border px-5"
          >
            Confirm wallet payment
          </button>
        </>
      )}
      {state.status === 'quote' && (
        <>
          <p>
            Confirm within 60 seconds. We’ll recheck the price before charging.
          </p>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" name="region" value="US" required />
            {retail
              ? 'My account can redeem codes for the United States.'
              : 'My PlayStation account region is United States.'}
          </label>
          <input type="hidden" name="token" value={state.token} />
          <input type="hidden" name="expiresAt" value={state.expiresAt} />
        </>
      )}
      {(state.status === 'error' || state.status === 'quote') &&
        state.message && <p role="alert">{state.message}</p>}
      <button
        type="submit"
        name="intent"
        value={
          reviewOnly ? 'review' : state.status === 'quote' ? 'confirm' : 'quote'
        }
        disabled={pending}
        className="min-h-11 w-full rounded-lg bg-store-primary px-5 py-3 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-store-primary disabled:opacity-60"
      >
        {state.status === 'quote'
          ? 'Confirm wallet payment'
          : state.status === 'review'
            ? 'Refresh wallet price'
            : 'Get wallet price'}
      </button>
    </form>
  );
}
