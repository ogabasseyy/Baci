import type { ComponentProps } from 'react';
import { CheckoutCryptoPaymentModal } from './CheckoutCryptoPaymentModal';
import { CryptoSelectionModal } from './CryptoSelectionModal';
import { OpenOxygenConflictModal } from './OpenOxygenConflictModal';
import type { useCheckoutCryptoPayment } from './use-checkout-crypto-payment';
import type { MobileOpenOxygenConflictDialogController } from './use-mobile-open-oxygen-conflict-dialog';

interface Props {
  crypto: ReturnType<typeof useCheckoutCryptoPayment>;
  oxygenConflict?: MobileOpenOxygenConflictDialogController;
  clearCart: ComponentProps<typeof CheckoutCryptoPaymentModal>['clearCart'];
  colors: ComponentProps<typeof CheckoutCryptoPaymentModal>['colors'];
  isProcessing: boolean;
}

export function CheckoutPaymentOverlays({
  crypto,
  oxygenConflict,
  clearCart,
  colors,
  isProcessing,
}: Props) {
  return (
    <>
      <CryptoSelectionModal
        visible={crypto.showCryptoSelection}
        onClose={() => crypto.setShowCryptoSelection(false)}
        onConfirm={crypto.handleCryptoConfirm}
        isProcessing={isProcessing}
      />
      <CheckoutCryptoPaymentModal
        clearCart={clearCart}
        colors={colors}
        cryptoPayment={crypto.cryptoPayment}
        onChangeSelection={() => {
          crypto.setCryptoPayment(null);
          crypto.setShowCryptoSelection(true);
        }}
        onClosePayment={() => crypto.setCryptoPayment(null)}
      />
      <OpenOxygenConflictModal
        colors={colors}
        openOrder={oxygenConflict?.openOrder ?? null}
        onResolve={(choice) => oxygenConflict?.resolveChoice(choice)}
      />
    </>
  );
}
