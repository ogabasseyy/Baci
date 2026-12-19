import type { PiggyvestBank } from './transfers';

// Cross-provider alias confirmed in sandbox. Require both the Paystack
// code and canonical name, and refuse ambiguous bank lists.
export function matchPayoutBank(
  verified: PiggyvestBank,
  banks: PiggyvestBank[]
) {
  const name = verified.name.trim().toLowerCase();
  const gt = verified.code === '058' && name === 'guaranty trust bank';
  const candidates = banks.filter((b) => {
    const candidate = b.name.trim().toLowerCase();
    return candidate === name || (gt && candidate === 'gt bank');
  });
  const bank = candidates[0];
  if (
    !name ||
    !bank ||
    candidates.length !== 1 ||
    !bank.code.trim() ||
    banks.filter((entry) => entry.code === bank.code).length !== 1
  )
    return undefined;
  return bank;
}
