'use client';

import { Info, Layers, Trash2 } from 'lucide-react';
import type React from 'react';

interface CartPodSplitDividerProps {
  combinedTotal: number;
  onlineItemCount: number;
  currencySymbol?: string;
  onPrepayAll: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onRemoveOnlineItems: () => void;
}

export function CartPodSplitDivider({
  combinedTotal,
  onlineItemCount,
  currencySymbol = '₦',
  onPrepayAll,
  onRemoveOnlineItems,
}: CartPodSplitDividerProps) {
  return (
    <section
      aria-label="Separate delivery fee notice"
      className="my-2 rounded-2xl border border-store-primary/30 bg-store-secondary/80 text-store-secondary-text px-4 py-3.5 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity"
    >
      <div className="flex items-center gap-2 text-store-background-text">
        <span className="h-px flex-1 bg-store-border" aria-hidden="true" />
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide px-2.5 py-0.5 rounded-full bg-store-background border border-store-border text-store-background-text">
          <Info size={13} className="text-store-primary" aria-hidden="true" />
          Separate checkouts apply 2 delivery fees
        </span>
        <span className="h-px flex-1 bg-store-border" aria-hidden="true" />
      </div>

      <p className="text-xs text-store-background-text/75 text-center mt-2">
        Want 1 delivery fee? Prepay for all items together, or remove{' '}
        {onlineItemCount === 1
          ? 'the online-only item'
          : `${onlineItemCount} online-only items`}{' '}
        to stick with Pay on Delivery.
      </p>

      <div className="mt-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2">
        <button
          type="button"
          onClick={onPrepayAll}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-store-primary hover:bg-store-primary/90 text-store-primary-text text-xs font-bold px-3.5 py-2.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
        >
          <Layers size={14} aria-hidden="true" />
          Prepay for all • {currencySymbol}
          {combinedTotal.toLocaleString()} (1 delivery fee)
        </button>

        <button
          type="button"
          onClick={onRemoveOnlineItems}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-store-background hover:bg-store-secondary text-store-background-text border border-store-border text-xs font-semibold px-3.5 py-2.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
        >
          <Trash2 size={14} aria-hidden="true" />
          Remove online-only {onlineItemCount === 1 ? 'item' : 'items'}
        </button>
      </div>
    </section>
  );
}
