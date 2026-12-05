export function isPartnerInvoiceShippingHold(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === '23514' &&
    error.message?.includes('partner_invoice_payment_required_for_shipping') ===
      true
  );
}

export class OrderShipmentBookingError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly providerReference?: string,
    readonly details?: {
      availableBalance: number;
      chargedAmount: number;
      shortfall: number;
    }
  ) {
    super(message);
    this.name = 'OrderShipmentBookingError';
  }
}
