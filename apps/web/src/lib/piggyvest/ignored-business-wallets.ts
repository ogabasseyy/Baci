import 'server-only';

/**
 * Parses operator-configured PiggyVest business Savings Profile subaccount IDs
 * (comma-separated) whose interest payouts are merchant business interest, not
 * customer savings plan payouts. Checked only after primary paid-interest
 * intake declines the delivery as `not_handled`.
 */
export function isIgnoredPiggyvestBusinessWallet(
  walletId: string | null | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  if (!walletId) return false;
  const raw = env.PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS;
  if (!raw) return false;
  const configured = new Set(
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  );
  return configured.has(walletId.trim());
}
