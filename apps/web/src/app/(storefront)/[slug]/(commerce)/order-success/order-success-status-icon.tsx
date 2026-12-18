import { AlertCircle, CheckCircle, Loader2, ShieldAlert } from 'lucide-react';

export function OrderSuccessStatusIcon({
  hasExpiredLinkState = false,
  hasValidatedOrder,
  hasRecoveryState,
}: {
  hasExpiredLinkState?: boolean;
  hasValidatedOrder: boolean;
  hasRecoveryState: boolean;
}) {
  return (
    <div
      className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6 ${
        hasValidatedOrder
          ? 'bg-green-100'
          : hasRecoveryState
            ? 'bg-amber-100'
            : 'bg-store-secondary'
      }`}
    >
      {hasValidatedOrder ? (
        <CheckCircle className="size-10 text-green-600" />
      ) : hasExpiredLinkState ? (
        <ShieldAlert className="size-10 text-amber-600" />
      ) : hasRecoveryState ? (
        <AlertCircle className="size-10 text-amber-600" />
      ) : (
        <Loader2 className="size-10 animate-spin text-store-secondary-text" />
      )}
    </div>
  );
}
