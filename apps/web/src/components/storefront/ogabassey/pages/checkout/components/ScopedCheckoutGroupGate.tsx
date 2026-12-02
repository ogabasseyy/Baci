'use client';

import type { PayOnDeliveryCheckoutGroup } from '@baci/shared/contracts';
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';

interface ScopedCheckoutGroupGateProps {
  status: 'loading' | 'error';
  group: PayOnDeliveryCheckoutGroup;
  onReturnToCart: () => void;
  onPayAllOnline: () => void;
}

export function getScopedCheckoutGroupGateFallback({
  scopedGroupBlocked,
  awaitingGroupResolution,
  checkoutGroup,
  resumeOrderId,
  oxygenOrderId,
  onReturnToCart,
  onPayAllOnline,
}: {
  scopedGroupBlocked: boolean;
  awaitingGroupResolution: boolean;
  checkoutGroup: PayOnDeliveryCheckoutGroup;
  resumeOrderId: string | null | undefined;
  oxygenOrderId: string | null | undefined;
  onReturnToCart: () => void;
  onPayAllOnline: () => void;
}): ReactNode {
  if (!scopedGroupBlocked || resumeOrderId || oxygenOrderId) return null;
  return (
    <ScopedCheckoutGroupGate
      status={awaitingGroupResolution ? 'loading' : 'error'}
      group={checkoutGroup}
      onReturnToCart={onReturnToCart}
      onPayAllOnline={onPayAllOnline}
    />
  );
}

export function ScopedCheckoutGroupGate({
  status,
  group,
  onReturnToCart,
  onPayAllOnline,
}: ScopedCheckoutGroupGateProps) {
  const groupLabel =
    group === 'pod' ? 'Pay on Delivery items' : 'online-payment items';

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4 py-12 bg-store-background">
      <div className="w-full max-w-md rounded-2xl border border-store-border bg-store-background text-store-background-text p-6 shadow-xs text-center space-y-4">
        {status === 'loading' ? (
          <>
            <div className="mx-auto size-11 rounded-full bg-store-primary/10 text-store-primary flex items-center justify-center">
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold">
                Preparing your {groupLabel}
              </h1>
              <p className="text-sm text-store-background-text/70">
                Verifying which items belong in this checkout group before
                continuing.
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="mx-auto size-11 rounded-full bg-store-primary/10 text-store-primary flex items-center justify-center">
              <AlertCircle className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold">
                Couldn&apos;t verify your checkout group
              </h1>
              <p className="text-sm text-store-background-text/70">
                We couldn&apos;t confirm which items belong in your{' '}
                {groupLabel} right now. Return to your cart to try again or pay
                for all items online together.
              </p>
            </div>
            <div className="flex flex-col gap-2.5 pt-2">
              <button
                type="button"
                onClick={onReturnToCart}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-store-primary hover:bg-store-primary/90 text-store-primary-text font-bold text-sm py-3 px-4 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98]"
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
                Return to Cart
              </button>
              <button
                type="button"
                onClick={onPayAllOnline}
                className="w-full inline-flex items-center justify-center rounded-xl border border-store-border bg-store-background hover:bg-store-background-text/5 text-store-background-text font-semibold text-sm py-3 px-4 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98]"
              >
                Pay for all online (1 delivery fee)
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
