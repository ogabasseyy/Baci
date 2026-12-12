export function isPartnerInvoiceShippingHold(error: {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
}): boolean {
  return (
    error.code === '23514' &&
    [error.message, error.details, error.hint].some(
      (value) =>
        typeof value === 'string' &&
        value.includes('partner_invoice_payment_required_for_shipping')
    )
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
