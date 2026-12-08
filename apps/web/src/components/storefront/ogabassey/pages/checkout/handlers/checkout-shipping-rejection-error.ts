export class CheckoutShippingRejectionError extends Error {
  readonly rejectionCode?: string;

  constructor(message: string, rejectionCode?: string) {
    super(message);
    this.name = 'CheckoutShippingRejectionError';
    this.rejectionCode = rejectionCode;
  }
}

export function isCheckoutShippingRejectionError(
  error: unknown
): error is CheckoutShippingRejectionError {
  return (
    error instanceof CheckoutShippingRejectionError ||
    (error instanceof Error && error.name === 'CheckoutShippingRejectionError')
  );
}
