'use client';

import { RotateCcw } from 'lucide-react';
import type React from 'react';
import type { CartItem } from '@/hooks/cart';
import { cleanUsableImage } from '../components/category-recent-carousel-images';
import { CartPodGroupSection } from './cart-pod-group-section';
import { CartPodSplitDivider } from './cart-pod-split-divider';
import type { CartPagePodSplitController } from './use-cart-page-pod-split';

export function CartRemovedOnlineNotice({
  removedCount,
  undoError,
  onUndo,
}: {
  removedCount: number;
  undoError: string | null;
  onUndo: () => void;
}) {
  if (removedCount <= 0) return null;

  return (
    <div
      role="status"
      className="mb-4 rounded-xl border border-store-border bg-store-background text-store-background-text px-4 py-3 flex items-center justify-between gap-3 shadow-xs transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity"
    >
      <div className="space-y-0.5 text-xs sm:text-sm">
        <p className="font-medium">
          Removed {removedCount}{' '}
          {removedCount === 1 ? 'online-only item' : 'online-only items'}. Your
          cart is now ready for Pay on Delivery.
        </p>
        {undoError && (
          <p role="alert" className="text-xs text-store-primary font-medium">
            {undoError}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onUndo}
        className="inline-flex items-center gap-1.5 rounded-lg bg-store-primary hover:bg-store-primary/90 px-3 py-1.5 text-xs font-bold text-store-primary-text shrink-0 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
      >
        <RotateCcw size={13} aria-hidden="true" />
        Undo
      </button>
    </div>
  );
}

export function CartPagePodSplitView({
  displayCartTotal,
  podSplit,
  renderCartLineItem,
}: {
  displayCartTotal: number;
  podSplit: CartPagePodSplitController;
  renderCartLineItem: (
    item: CartItem,
    index: number,
    isFirstItem: boolean
  ) => React.ReactNode;
}) {
  const firstPodImageIndex = podSplit.podItems.findIndex((item) =>
    Boolean(cleanUsableImage(item.image))
  );
  const firstPrepaidImageIndex =
    firstPodImageIndex === -1
      ? podSplit.prepaidItems.findIndex((item) =>
          Boolean(cleanUsableImage(item.image))
        )
      : -1;

  return (
    <>
      <CartPodGroupSection
        variant="pod"
        itemCount={podSplit.podItems.length}
        groupSubtotal={podSplit.podGroupTotal}
        podGroupSummary={podSplit.podGroupSummary}
        onCheckoutGroup={(event) => podSplit.startCheckout(event, 'pod')}
      >
        {podSplit.podItems.map((item, index) =>
          renderCartLineItem(item, index, index === firstPodImageIndex)
        )}
      </CartPodGroupSection>

      <CartPodSplitDivider
        combinedTotal={displayCartTotal}
        onlineItemCount={podSplit.prepaidItems.length}
        onPrepayAll={(event) => podSplit.startCheckout(event, 'all')}
        onRemoveOnlineItems={podSplit.handleRemoveOnlineItems}
      />

      <CartPodGroupSection
        variant="prepaid"
        itemCount={podSplit.prepaidItems.length}
        groupSubtotal={podSplit.prepaidGroupTotal}
        onCheckoutGroup={(event) => podSplit.startCheckout(event, 'prepaid')}
      >
        {podSplit.prepaidItems.map((item, index) =>
          renderCartLineItem(item, index, index === firstPrepaidImageIndex)
        )}
      </CartPodGroupSection>
    </>
  );
}
