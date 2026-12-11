import type { ComponentProps } from 'react';
import { PaymentOptionsPanel } from './PaymentOptionsPanel';

/** Synchronous stand-in for `DeferredPaymentOptionsPanel` used by `PaymentStep` tests. */
export function DeferredPaymentOptionsPanel(
  props: ComponentProps<typeof PaymentOptionsPanel>
) {
  return <PaymentOptionsPanel {...props} />;
}
