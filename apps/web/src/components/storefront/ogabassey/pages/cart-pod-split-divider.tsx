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
      className="my-2 rounded-2xl border border-amber-200/90 bg-amber-50/75 px-4 py-3.5 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity"
    >
      <div className="flex items-center gap-2 text-amber-950">
        <span className="h-px flex-1 bg-amber-300/80" aria-hidden="true" />
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide px-2.5 py-0.5 rounded-full bg-amber-100 border border-amber-300/80">
          <Info size={13} aria-hidden="true" />
          Separate checkouts apply 2 delivery fees
        </span>
        <span className="h-px flex-1 bg-amber-300/80" aria-hidden="true" />
      </div>

      <p className="text-xs text-amber-900/90 text-center mt-2">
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
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-bold px-3.5 py-2.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
        >
          <Layers size={14} aria-hidden="true" />
          Prepay for all • {currencySymbol}
          {combinedTotal.toLocaleString()} (1 delivery fee)
        </button>

        <button
          type="button"
          onClick={onRemoveOnlineItems}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white hover:bg-amber-100/70 text-amber-950 border border-amber-300 text-xs font-semibold px-3.5 py-2.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
        >
          <Trash2 size={14} aria-hidden="true" />
          Remove online-only {onlineItemCount === 1 ? 'item' : 'items'}
        </button>
      </div>
    </section>
  );
}
