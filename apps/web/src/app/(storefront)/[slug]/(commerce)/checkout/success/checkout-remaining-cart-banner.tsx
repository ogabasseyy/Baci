'use client';

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { asRoute } from '@/lib/routes';

export function CheckoutRemainingCartBanner({
  remainingCount,
  getHref,
}: {
  remainingCount: number;
  getHref: (path: string) => string;
}) {
  if (remainingCount <= 0) return null;

  return (
    <section
      aria-label="Remaining cart items"
      className="rounded-2xl border border-store-border bg-store-background text-store-background-text p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div>
        <h2 className="text-base font-bold">
          You still have {remainingCount}{' '}
          {remainingCount === 1 ? 'item' : 'items'} waiting in your cart
        </h2>
        <p className="text-sm text-store-background-text/75 mt-0.5">
          Ready to complete your remaining order whenever you are.
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Link
          href={asRoute(getHref('/checkout'))}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-store-primary hover:bg-store-primary/90 text-store-primary-text text-sm font-bold px-4 py-2.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
        >
          Checkout remaining items
          <ArrowRight className="size-4" />
        </Link>
        <Link
          href={asRoute(getHref('/cart'))}
          className="inline-flex items-center justify-center rounded-xl border border-store-border bg-store-background hover:bg-store-background-text/5 text-store-background-text text-sm font-semibold px-3.5 py-2.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
        >
          View cart
        </Link>
      </div>
    </section>
  );
}
