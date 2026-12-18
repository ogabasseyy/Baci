import { MessageCircle } from 'lucide-react';

export function MobileAdminPreviewPanel({
  hidden,
  negotiationApproved,
  onToggleApprove,
}: {
  hidden: boolean;
  negotiationApproved: boolean;
  onToggleApprove: () => void;
}) {
  return (
    <div
      role="tabpanel"
      id="showcase-panel-mobile-admin"
      aria-labelledby="showcase-tab-mobile-admin"
      hidden={hidden}
      className="grid gap-6 lg:grid-cols-2 items-center rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-6"
    >
      <div className="space-y-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300">
          iOS &amp; Android Admin App
        </span>
        <h4 className="text-xl font-bold text-primary dark:text-white">
          Approve offers, recover carts &amp; track profit on the go
        </h4>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Manage every branch from your pocket: approve live price negotiations,
          follow up on failed checkouts via WhatsApp, scan barcodes, log
          expenses with receipt photos, and export PDF tax ledgers.
        </p>
      </div>

      <div className="rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
          <div>
            <p className="text-xs font-semibold text-primary dark:text-white">
              New Offer · ₦112,000
            </p>
            <p className="text-xs text-muted-foreground">
              Ada O. · Leather Weekender Bag
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleApprove}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              negotiationApproved
                ? 'bg-emerald-600 text-white'
                : 'bg-primary text-primary-foreground dark:bg-white dark:text-slate-950'
            }`}
          >
            {negotiationApproved ? 'Approved ✓' : 'Accept Offer'}
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
          <div>
            <p className="text-xs font-semibold text-primary dark:text-white">
              Abandoned Transfer · ₦64,500
            </p>
            <p className="text-xs text-muted-foreground">
              Gateway timeout · 12 mins ago
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <MessageCircle className="size-3.5" aria-hidden="true" />
            <span>WhatsApp</span>
          </span>
        </div>
      </div>
    </div>
  );
}
