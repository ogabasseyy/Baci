import { CheckCircle2 } from 'lucide-react';

const LIST_PRICE = 120_000;

export function NegotiationPreviewPanel({
  hidden,
  offerAmount,
  onSelectOffer,
}: {
  hidden: boolean;
  offerAmount: number;
  onSelectOffer: (value: number) => void;
}) {
  const isAutoAccepted = offerAmount >= 117_600;
  const counterOffer = 117_600;

  return (
    <div
      role="tabpanel"
      id="showcase-panel-negotiation"
      aria-labelledby="showcase-tab-negotiation"
      hidden={hidden}
      className="grid gap-6 lg:grid-cols-2 items-center rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-6"
    >
      <div className="space-y-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          Margin-Protected Haggling · Pro+
        </span>
        <h4 className="text-xl font-bold text-primary dark:text-white">
          Close hesitant buyers without hurting your margins
        </h4>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Shoppers propose a price on a single item or their entire cart. Baci
          auto-accepts within your safe margin cap, counters intelligently, or
          routes custom offers straight to your Mobile Admin app.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {[
            { label: 'Offer ₦118,000 (Auto-Accept)', value: 118_000 },
            { label: 'Offer ₦110,000 (Counter-Offer)', value: 110_000 },
          ].map((preset) => (
            <button
              key={preset.value}
              type="button"
              onClick={() => onSelectOffer(preset.value)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                offerAmount === preset.value
                  ? 'bg-primary text-primary-foreground dark:bg-white dark:text-slate-950 border-primary dark:border-white'
                  : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-accent'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold text-primary dark:text-white">
            Leather Weekender Bag
          </span>
          <span className="text-muted-foreground">
            List: ₦{LIST_PRICE.toLocaleString()}
          </span>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 border border-slate-200/70 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Customer offer</span>
            <span className="font-bold text-primary dark:text-white text-sm">
              ₦{offerAmount.toLocaleString()}
            </span>
          </div>
          {isAutoAccepted ? (
            <div className="flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300 pt-1">
              <CheckCircle2
                className="size-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>
                Within your 2% margin floor—offer auto-accepted and locked in
                cart!
              </span>
            </div>
          ) : (
            <p className="text-xs text-amber-700 dark:text-amber-300 font-medium pt-1">
              Below floor—Baci sends a margin-safe counter-offer of ₦
              {counterOffer.toLocaleString()} or routes price-match evidence to
              Mobile Admin.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
