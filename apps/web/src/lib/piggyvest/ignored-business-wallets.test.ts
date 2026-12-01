import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isIgnoredPiggyvestBusinessWallet } from './ignored-business-wallets';

describe('isIgnoredPiggyvestBusinessWallet', () => {
  it('returns false when the env var is unset or empty', () => {
    expect(
      isIgnoredPiggyvestBusinessWallet('01KFZG545GASPKNGK4CD2EWBYE', {})
    ).toBe(false);
    expect(
      isIgnoredPiggyvestBusinessWallet('01KFZG545GASPKNGK4CD2EWBYE', {
        PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS: '  ,  ',
      })
    ).toBe(false);
  });

  it('matches exact trimmed wallet IDs from comma-separated configuration', () => {
    const env = {
      PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS:
        ' 01KFZG545GASPKNGK4CD2EWBYE , 01KANDA7A3X0RY60K7FFBMW4EQ ',
    };
    expect(
      isIgnoredPiggyvestBusinessWallet('01KFZG545GASPKNGK4CD2EWBYE', env)
    ).toBe(true);
    expect(
      isIgnoredPiggyvestBusinessWallet('01KANDA7A3X0RY60K7FFBMW4EQ', env)
    ).toBe(true);
    expect(
      isIgnoredPiggyvestBusinessWallet('01M7KRXFENWHAH3H0XCVXXNCKK', env)
    ).toBe(false);
    expect(isIgnoredPiggyvestBusinessWallet(null, env)).toBe(false);
    expect(isIgnoredPiggyvestBusinessWallet(undefined, env)).toBe(false);
  });
});
