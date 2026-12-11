'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import { runPilotWalletAction } from './pilot-wallet-action';

export function PilotWalletForm({
  productId,
  denomination,
}: {
  productId: string;
  denomination: number;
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
    <form action={action} className="space-y-3 rounded-md border p-4">
      <h2 className="font-semibold">
        PlayStation US {`$${denomination}`} wallet pilot
      </h2>
      <input type="hidden" name="productId" value={productId} />
      {state.status === 'quote' && (
        <>
          <p role="status">
            {new Intl.NumberFormat('en-NG', {
              style: 'currency',
              currency: 'NGN',
            }).format(state.totalKobo / 100)}
          </p>
          <p>
            Confirm within 60 seconds. We’ll recheck the price before charging.
          </p>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" name="region" value="US" required />
            My PlayStation account region is United States.
          </label>
          <input type="hidden" name="token" value={state.token} />
          <input type="hidden" name="expiresAt" value={state.expiresAt} />
        </>
      )}
      {state.status === 'error' && <p role="alert">{state.message}</p>}
      <button
        type="submit"
        name="intent"
        value={state.status === 'quote' ? 'confirm' : 'quote'}
        disabled={pending}
        className="min-h-11 rounded-md border px-4 py-2 font-semibold"
      >
        {state.status === 'quote'
          ? 'Confirm wallet payment'
          : 'Get pilot price'}
      </button>
    </form>
  );
}
