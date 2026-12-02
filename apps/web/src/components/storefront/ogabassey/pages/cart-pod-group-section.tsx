'use client';

import type { PayOnDeliveryGroupSummary } from '@baci/shared/contracts';
import { payOnDeliveryReasonCopy } from '@baci/shared/contracts';
import { AlertCircle, ArrowRight, CreditCard, Truck } from 'lucide-react';
import type React from 'react';

interface CartPodGroupSectionProps {
  variant: 'pod' | 'prepaid';
  itemCount: number;
  groupSubtotal: number;
  currencySymbol?: string;
  podGroupSummary?: PayOnDeliveryGroupSummary | null;
  onCheckoutGroup: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}

export function CartPodGroupSection({
  variant,
  itemCount,
  groupSubtotal,
  currencySymbol = '₦',
  podGroupSummary,
  onCheckoutGroup,
  children,
}: CartPodGroupSectionProps) {
  const isPod = variant === 'pod';
  const subtotalWarning =
    isPod &&
    podGroupSummary &&
    !podGroupSummary.eligible &&
    podGroupSummary.reasonCode
      ? payOnDeliveryReasonCopy[podGroupSummary.reasonCode]
      : null;

  return (
    <section
      aria-label={
        isPod ? 'Pay on Delivery eligible items' : 'Online payment only items'
      }
      className="bg-store-background text-store-background-text rounded-2xl border border-store-border shadow-xs overflow-hidden transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity"
    >
      <div
        className={`px-4 py-3 border-b border-store-border flex items-center justify-between gap-2 ${
          isPod ? 'bg-store-primary/10' : 'bg-store-secondary/80'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`size-8 rounded-lg flex items-center justify-center shrink-0 ${
              isPod
                ? 'bg-store-primary text-store-primary-text'
                : 'bg-store-accent text-store-accent-text'
            }`}
          >
            {isPod ? (
              <Truck size={16} aria-hidden="true" />
            ) : (
              <CreditCard size={16} aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-store-background-text truncate">
              {isPod ? 'Pay on Delivery Eligible' : 'Online Payment Only'}
            </h2>
            <p className="text-xs text-store-background-text/70">
              {itemCount} {itemCount === 1 ? 'item' : 'items'} •{' '}
              {isPod
                ? 'Pay cash/POS when delivered or online'
                : 'Card, Bank Transfer, or Installments'}
            </p>
          </div>
        </div>
        <span className="text-sm font-bold text-store-background-text shrink-0">
          {currencySymbol}
          {groupSubtotal.toLocaleString()}
        </span>
      </div>

      <div className="p-3 sm:p-4 space-y-3">{children}</div>

      <div className="px-4 py-3 bg-store-secondary/50 border-t border-store-border space-y-2.5">
        {subtotalWarning && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl bg-store-primary/10 border border-store-primary/30 px-3 py-2 text-xs text-store-background-text"
          >
            <AlertCircle
              size={15}
              className="text-store-primary shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{subtotalWarning}</span>
          </div>
        )}
        <button
          type="button"
          onClick={onCheckoutGroup}
          className={`w-full font-bold py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] ${
            isPod
              ? 'bg-store-primary hover:bg-store-primary/90 text-store-primary-text'
              : 'bg-store-accent hover:bg-store-accent/90 text-store-accent-text'
          }`}
        >
          <span>
            {isPod ? 'Checkout Pay on Delivery items' : 'Checkout Online items'}
          </span>
          <span className="opacity-60">•</span>
          <span>
            {currencySymbol}
            {groupSubtotal.toLocaleString()}
          </span>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
