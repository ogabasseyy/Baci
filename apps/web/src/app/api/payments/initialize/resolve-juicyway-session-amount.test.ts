import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConvertNgnKoboToUsdtCents = vi.fn();

vi.mock('@/lib/juicyway', () => ({
  convertNgnKoboToUsdtCents: (...args: unknown[]) =>
    mockConvertNgnKoboToUsdtCents(...args),
}));

import { resolveJuicywaySessionAmount } from './resolve-juicyway-session-amount';

describe('resolveJuicywaySessionAmount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the original minor-unit amount without conversion for non-crypto sessions', async () => {
    const result = await resolveJuicywaySessionAmount({
      isCryptoPayment: false,
      amountInMinor: 500000,
      cryptoCurrency: 'USDT',
    });

    expect(result).toEqual({ sessionAmount: 500000 });
    expect(mockConvertNgnKoboToUsdtCents).not.toHaveBeenCalled();
  });

  it('converts NGN kobo using the selected stablecoin for crypto sessions', async () => {
    mockConvertNgnKoboToUsdtCents.mockResolvedValueOnce({
      usdtCents: 18960,
      rate: 1354.28,
      ngnAmount: 255600,
    });

    const result = await resolveJuicywaySessionAmount({
      isCryptoPayment: true,
      amountInMinor: 25560000,
      cryptoCurrency: 'USDC',
    });

    expect(result).toEqual({
      sessionAmount: 18960,
      conversionRate: 1354.28,
    });
    expect(mockConvertNgnKoboToUsdtCents).toHaveBeenCalledWith(
      25560000,
      'USDC'
    );
  });
});
