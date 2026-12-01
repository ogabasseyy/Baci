import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearRateCache,
  convertNgnKoboToUsdtCents,
  getNgnPerUsdt,
} from './rates';

vi.mock('../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const MOCK_RATE = 1535.05; // 1 USDT = ₦1,535.05

beforeEach(() => {
  clearRateCache();
  vi.restoreAllMocks();
  vi.stubEnv('JUICYWAY_EXCHANGE_RATE_READ_KEY', '');
  vi.stubEnv('JUICYWAY_BASE_URL', '');
});

afterEach(() => {
  clearRateCache();
  vi.unstubAllEnvs();
});

describe('getNgnPerUsdt', () => {
  it('fetches rate from CoinGecko', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tether: { ngn: MOCK_RATE } }),
    });

    const rate = await getNgnPerUsdt();

    expect(rate).toBe(MOCK_RATE);
    expect(fetch).toHaveBeenCalledWith(
      'https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=ngn',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it('returns cached rate within TTL', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tether: { ngn: MOCK_RATE } }),
    });

    const first = await getNgnPerUsdt();
    const second = await getNgnPerUsdt();

    expect(first).toBe(MOCK_RATE);
    expect(second).toBe(MOCK_RATE);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('throws when API returns non-ok status and no cache', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    });

    await expect(getNgnPerUsdt()).rejects.toThrow(
      'Unable to fetch NGN/USDT exchange rate'
    );
  });

  it('throws when rate is zero', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tether: { ngn: 0 } }),
    });

    await expect(getNgnPerUsdt()).rejects.toThrow(
      'Unable to fetch NGN/USDT exchange rate'
    );
  });

  it('throws when response shape is unexpected', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ bitcoin: { usd: 50000 } }),
    });

    await expect(getNgnPerUsdt()).rejects.toThrow(
      'Unable to fetch NGN/USDT exchange rate'
    );
  });

  it('falls back to stale cache on API failure', async () => {
    // First call: populate cache
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tether: { ngn: MOCK_RATE } }),
    });
    await getNgnPerUsdt();

    // Expire cache by advancing time
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60 * 1000);

    // Second call: API fails
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network down'));
    const rate = await getNgnPerUsdt();

    expect(rate).toBe(MOCK_RATE);
  });

  it('throws on network error with no cache', async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error('DNS resolution failed'));

    await expect(getNgnPerUsdt()).rejects.toThrow(
      'Unable to fetch NGN/USDT exchange rate'
    );
  });

  it('prefers Juicyway USDT->NGN buy rate when JUICYWAY_EXCHANGE_RATE_READ_KEY is set', async () => {
    vi.stubEnv('JUICYWAY_EXCHANGE_RATE_READ_KEY', 'sk_rate_reader');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          symbol: 'USDT-NGN',
          type: 'buy',
          locked: false,
          rate: 135318,
        },
      }),
    });

    const rate = await getNgnPerUsdt('USDT');

    expect(rate).toBe(1353.18);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'https://api.spendjuice.com/exchange/quote?source_currency=USDT&target_currency=NGN&lock=false',
      expect.objectContaining({
        method: 'GET',
        headers: {
          Authorization: 'sk_rate_reader',
          Accept: 'application/json',
        },
      })
    );
  });

  it('fetches and caches Juicyway USDC->NGN buy rate separately from USDT', async () => {
    vi.stubEnv('JUICYWAY_EXCHANGE_RATE_READ_KEY', 'sk_rate_reader');
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            symbol: 'USDT-NGN',
            type: 'buy',
            locked: false,
            rate: 135318,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            symbol: 'USDC-NGN',
            type: 'buy',
            locked: false,
            rate: 135428,
          },
        }),
      });

    expect(await getNgnPerUsdt('USDT')).toBe(1353.18);
    expect(await getNgnPerUsdt('USDC')).toBe(1354.28);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('falls back to CoinGecko when Juicyway returns a sell quote or non-ok status', async () => {
    vi.stubEnv('JUICYWAY_EXCHANGE_RATE_READ_KEY', 'sk_rate_reader');
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            symbol: 'USDT-NGN',
            type: 'sell',
            locked: false,
            rate: 145207,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tether: { ngn: MOCK_RATE } }),
      });

    const rate = await getNgnPerUsdt('USDT');

    expect(rate).toBe(MOCK_RATE);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('convertNgnKoboToUsdtCents', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tether: { ngn: 1535 } }),
    });
  });

  it('converts NGN 5000 (500000 kobo) to USDT cents', async () => {
    // ₦5,000 / 1535 = 3.2573... USDT → ceil(325.73) = 326 cents
    const result = await convertNgnKoboToUsdtCents(500000);

    expect(result.usdtCents).toBe(326);
    expect(result.rate).toBe(1535);
    expect(result.ngnAmount).toBe(5000);
  });

  it('converts NGN 1000 (100000 kobo) to USDT cents', async () => {
    // ₦1,000 / 1535 = 0.6514... USDT → ceil(65.14) = 66 cents
    const result = await convertNgnKoboToUsdtCents(100000);

    expect(result.usdtCents).toBe(66);
    expect(result.ngnAmount).toBe(1000);
  });

  it('rounds up to protect merchant', async () => {
    // ₦1,535 / 1535 = exactly 1.0 USDT = 100 cents (no rounding needed)
    const exact = await convertNgnKoboToUsdtCents(153500);
    expect(exact.usdtCents).toBe(100);

    // ₦1,536 / 1535 = 1.000651... USDT → ceil(100.065) = 101 cents
    const slightlyOver = await convertNgnKoboToUsdtCents(153600);
    expect(slightlyOver.usdtCents).toBe(101);
  });

  it('handles small amounts', async () => {
    // ₦100 (10000 kobo) / 1535 = 0.0651... USDT → ceil(6.51) = 7 cents
    const result = await convertNgnKoboToUsdtCents(10000);

    expect(result.usdtCents).toBe(7);
    expect(result.ngnAmount).toBe(100);
  });

  it('handles large amounts', async () => {
    // ₦1,000,000 / 1535 = 651.46... USDT → ceil(65146.5) = 65147 cents
    const result = await convertNgnKoboToUsdtCents(100000000);

    expect(result.usdtCents).toBe(65147);
    expect(result.ngnAmount).toBe(1000000);
  });
});

describe('clearRateCache', () => {
  it('forces a fresh fetch after clearing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tether: { ngn: 1500 } }),
    });

    await getNgnPerUsdt();
    expect(fetch).toHaveBeenCalledTimes(1);

    clearRateCache();

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tether: { ngn: 1600 } }),
    });

    const rate = await getNgnPerUsdt();
    expect(rate).toBe(1600);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
