import { CheckoutPaymentOverlays } from './CheckoutPaymentOverlays';
import { RedvaultOrderReview } from './redvault/RedvaultOrderReview';
import type { MobileOpenOxygenConflictDialogController } from './use-mobile-open-oxygen-conflict-dialog';

/** Payment and review overlays rendered above the checkout step content. */
export function CheckoutOverlays({
  redvaultReview,
  closeRedvaultReview,
  colors,
  crypto,
  oxygenConflict,
  clearCart,
  isProcessing,
}: {
  redvaultReview: Parameters<typeof RedvaultOrderReview>[0]['input'];
  closeRedvaultReview: () => void;
  colors: Parameters<typeof CheckoutPaymentOverlays>[0]['colors'];
  crypto: Parameters<typeof CheckoutPaymentOverlays>[0]['crypto'];
  oxygenConflict?: MobileOpenOxygenConflictDialogController;
  clearCart: Parameters<typeof CheckoutPaymentOverlays>[0]['clearCart'];
  isProcessing: boolean;
}) {
  return (
    <>
      <RedvaultOrderReview
        input={redvaultReview}
        onClose={closeRedvaultReview}
      />
      <CheckoutPaymentOverlays
        crypto={crypto}
        oxygenConflict={oxygenConflict}
        clearCart={clearCart}
        colors={colors}
        isProcessing={isProcessing}
      />
    </>
  );
}
