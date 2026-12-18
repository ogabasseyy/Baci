import { AppStoreBadges } from './AppStoreBadges';
export function FooterAppPayments() {
  return (
    <div>
      <h3 className="text-sm font-bold mb-4 text-current uppercase tracking-wider">
        Download App
      </h3>
      <div className="mb-6">
        <AppStoreBadges />
      </div>
      <div className="flex items-center gap-3 mt-1">
        <span className="text-xs text-current/65 font-medium">Secured by:</span>
        <div className="flex items-center gap-1 bg-store-background px-2 py-1 rounded border border-store-border shadow-sm opacity-90 hover:opacity-100 transition-opacity">
          <svg
            viewBox="0 0 24 24"
            className="size-4 text-store-primary fill-current"
            aria-hidden="true"
          >
            <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 14h-2v-2h2v2zm0-4h-2V7h2v6z" />
          </svg>
          <span className="text-[10px] font-bold text-store-background-text tracking-tight">
            Paystack
          </span>
        </div>

        <div className="flex items-center gap-1 bg-store-background px-2 py-1 rounded border border-store-border shadow-sm opacity-90 hover:opacity-100 transition-opacity">
          <svg
            viewBox="0 0 24 24"
            className="size-4 text-store-primary fill-current"
            aria-hidden="true"
          >
            <path d="M12 2L2 22h10l10-20H12zm0 6l-5 10h10L12 8z" />
          </svg>
          <span className="text-[10px] font-bold text-store-background-text tracking-tight">
            Flutterwave
          </span>
        </div>
      </div>
    </div>
  );
}
