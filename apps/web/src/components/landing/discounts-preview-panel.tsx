import { Tag } from 'lucide-react';

const LIST_PRICE = 120_000;

export function DiscountsPreviewPanel({
  hidden,
  appliedCode,
  onSelectCode,
}: {
  hidden: boolean;
  appliedCode: 'WELCOME10' | 'VIP5000';
  onSelectCode: (code: 'WELCOME10' | 'VIP5000') => void;
}) {
  const discountAmount =
    appliedCode === 'WELCOME10' ? Math.round(LIST_PRICE * 0.1) : 5_000;
  const finalTotal = LIST_PRICE - discountAmount;

  return (
    <div
      role="tabpanel"
      id="showcase-panel-discounts"
      aria-labelledby="showcase-tab-discounts"
      hidden={hidden}
      className="grid gap-6 lg:grid-cols-2 items-center rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-6"
    >
      <div className="space-y-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-purple-500/10 text-purple-700 dark:text-purple-300">
          Promotions &amp; Retention
        </span>
        <h4 className="text-xl font-bold text-primary dark:text-white">
          Discount codes, promo vouchers &amp; tiered loyalty built in
        </h4>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Launch percentage or fixed-amount codes with minimum order rules,
          usage limits, and category targeting—paired with Bronze-to-Diamond
          loyalty rewards that turn first-time shoppers into repeat buyers.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {(
            [
              { code: 'WELCOME10', label: 'Apply WELCOME10 (10% off)' },
              { code: 'VIP5000', label: 'Apply VIP5000 (₦5,000 off)' },
            ] as const
          ).map(({ code, label }) => (
            <button
              key={code}
              type="button"
              onClick={() => onSelectCode(code)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                appliedCode === code
                  ? 'bg-primary text-primary-foreground dark:bg-white dark:text-slate-950 border-primary dark:border-white'
                  : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-accent'
              }`}
            >
              <Tag className="size-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3 text-sm">
        <div className="flex justify-between text-muted-foreground">
          <span>Cart subtotal</span>
          <span>₦{LIST_PRICE.toLocaleString()}</span>
        </div>
        <div className="flex justify-between text-emerald-700 dark:text-emerald-300 font-medium">
          <span>Promo ({appliedCode})</span>
          <span>-₦{discountAmount.toLocaleString()}</span>
        </div>
        <div className="flex justify-between font-bold text-primary dark:text-white pt-2 border-t border-slate-200 dark:border-slate-800">
          <span>Checkout total</span>
          <span>₦{finalTotal.toLocaleString()}</span>
        </div>
        <p className="text-xs text-muted-foreground pt-1">
          +120 Loyalty Points earned toward Gold Tier (1.5× multiplier)
        </p>
      </div>
    </div>
  );
}
