/** User-facing errors when a selected checkout payment gateway is unavailable for a merchant. */
export const UNAVAILABLE_GATEWAY_MESSAGES: Partial<Record<string, string>> = {
  'bank-transfer-unavailable':
    'Bank transfer is not available for this store yet. Please choose a different payment method.',
  'paystack-unavailable':
    'Paystack is not available for this store yet. Please choose a different payment method.',
  'korapay-unavailable':
    'Korapay is not available for this store yet. Please choose a different payment method.',
  'redvault-unavailable':
    'Pay with UBA is not available right now. Please choose a different payment method.',
};
