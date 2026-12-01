/**
 * The IMEI providers a PiggyVest wallet payment can be delivered on: Sickw
 * (instant) and Petrock (asynchronous; its order is placed only once the
 * payment is confirmed, with no store-credit debit).
 */
export function isWalletPayableImeiProvider(provider: string): boolean {
  return provider === 'sickw' || provider === 'petrock';
}
