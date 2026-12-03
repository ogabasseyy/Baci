/**
 * Juicyway Rate Conversion
 * Converts NGN amounts to stablecoin (USDT/USDC) for Juicyway sessions.
 *
 * Juicyway treats amounts literally in the session currency — a USDT session
 * with amount=100000 means $100,000 USDT, NOT ₦1,000. We must convert
 * NGN → USDT/USDC before creating the session.
 *
 * Uses Juicyway's own buy rate (`source_currency=USDT|USDC&target_currency=NGN`)
 * via `JUICYWAY_EXCHANGE_RATE_READ_KEY` so the merchant receives at least the
 * full Naira value when settling/converting stablecoin proceeds back to NGN.
 * Falls back to CoinGecko (and then stale cache) if Juicyway's quote API is
 * unconfigured or unavailable.
 */

import { logger } from '../logger';
import type { JuicywayStablecoin } from './types';

// Cache rate for 5 minutes to avoid hammering the API
const RATE_CACHE_TTL_MS = 5 * 60 * 1000;
const cachedRates = new Map<
  JuicywayStablecoin,
  { ngnPerStablecoin: number; fetchedAt: number }
>();

const COINGECKO_ASSET_IDS: Record<JuicywayStablecoin, string> = {
  USDT: 'tether',
  USDC: 'usd-coin',
};

interface JuicywayExchangeQuotePayload {
  data?: {
    symbol?: unknown;
    type?: unknown;
    locked?: unknown;
    rate?: unknown;
  };
}

function getJuicywayQuoteBaseUrl(): string {
  const configured = process.env.JUICYWAY_BASE_URL?.trim();
  return configured && configured.length > 0
    ? configured.replace(/\/+$/, '')
    : 'https://api.spendjuice.com';
}

async function fetchJuicywayBuyRate(
  stablecoin: JuicywayStablecoin,
  rateKey: string
): Promise<number> {
  const url = `${getJuicywayQuoteBaseUrl()}/exchange/quote?source_currency=${stablecoin}&target_currency=NGN&lock=false`;
  const res = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      Authorization: rateKey,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    throw new Error(`Juicyway quote returned ${res.status}`);
  }

  const payload = (await res.json()) as JuicywayExchangeQuotePayload;
  const quote = payload?.data;
  const expectedSymbol = `${stablecoin}-NGN`;

  if (
    quote?.symbol !== expectedSymbol ||
    quote.type !== 'buy' ||
    quote.locked !== false ||
    typeof quote.rate !== 'number' ||
    !Number.isSafeInteger(quote.rate) ||
    quote.rate <= 0
  ) {
    logger.warn({
      message: 'Rejected unexpected Juicyway quote payload shape',
      expectedSymbol,
      symbol: quote?.symbol,
      type: quote?.type,
      locked: quote?.locked,
      rateType: typeof quote?.rate,
    });
    throw new Error(`Invalid Juicyway quote for ${expectedSymbol}`);
  }

  // Juicyway quotes NGN rates in minor units (kobo per 1 stablecoin).
  return quote.rate / 100;
}

async function fetchCoinGeckoRate(
  stablecoin: JuicywayStablecoin
): Promise<number> {
  const assetId = COINGECKO_ASSET_IDS[stablecoin];
  const res = await fetch(
    `https://api.coingecko.com/api/v3/simple/price?ids=${assetId}&vs_currencies=ngn`,
    { signal: AbortSignal.timeout(5000) }
  );

  if (!res.ok) {
    throw new Error(`CoinGecko returned ${res.status}`);
  }

  const data = (await res.json()) as Record<string, { ngn?: number }>;
  const rate = data?.[assetId]?.ngn;

  if (!rate || rate <= 0) {
    throw new Error(`Invalid rate from CoinGecko: ${rate}`);
  }

  return rate;
}

/**
 * Fetch the current NGN per 1 stablecoin (USDT/USDC) exchange rate.
 * Prefers Juicyway's buy rate (`USDT->NGN` / `USDC->NGN`) when
 * `JUICYWAY_EXCHANGE_RATE_READ_KEY` is configured, falling back to CoinGecko
 * and finally to stale cache if both fail.
 */
export async function getNgnPerUsdt(
  stablecoin: JuicywayStablecoin = 'USDT'
): Promise<number> {
  const cached = cachedRates.get(stablecoin);
  if (cached && Date.now() - cached.fetchedAt < RATE_CACHE_TTL_MS) {
    return cached.ngnPerStablecoin;
  }

  const rateKey = process.env.JUICYWAY_EXCHANGE_RATE_READ_KEY?.trim();
  if (rateKey) {
    try {
      const rate = await fetchJuicywayBuyRate(stablecoin, rateKey);
      cachedRates.set(stablecoin, {
        ngnPerStablecoin: rate,
        fetchedAt: Date.now(),
      });

      logger.info({
        message: 'Fetched NGN/USDT rate',
        stablecoin,
        ngnPerUsdt: rate,
        source: 'juicyway',
      });

      return rate;
    } catch (error) {
      logger.warn({
        message:
          'Juicyway exchange rate unavailable, falling back to CoinGecko',
        stablecoin,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  try {
    const rate = await fetchCoinGeckoRate(stablecoin);
    cachedRates.set(stablecoin, {
      ngnPerStablecoin: rate,
      fetchedAt: Date.now(),
    });

    logger.info({
      message: 'Fetched NGN/USDT rate',
      stablecoin,
      ngnPerUsdt: rate,
      source: 'coingecko',
    });

    return rate;
  } catch (error) {
    logger.error({
      message: 'Failed to fetch NGN/USDT rate',
      stablecoin,
      error: error instanceof Error ? error.message : String(error),
    });

    // Use cached rate if available (even if stale)
    if (cached) {
      logger.warn({
        message: 'Using stale cached rate',
        stablecoin,
        ngnPerUsdt: cached.ngnPerStablecoin,
        ageMs: Date.now() - cached.fetchedAt,
      });
      return cached.ngnPerStablecoin;
    }

    throw new Error(
      'Unable to fetch NGN/USDT exchange rate. Please try again.'
    );
  }
}

/**
 * Convert NGN minor units (kobo) to stablecoin minor units (cents).
 *
 * @param ngnKobo - Amount in NGN kobo (e.g., 500000 = ₦5,000)
 * @param stablecoin - Target stablecoin (`USDT` or `USDC`, defaults to `USDT`)
 * @returns Stablecoin amount in minor units (cents), rounded up to ensure
 *          the merchant receives at least the NGN equivalent.
 */
export async function convertNgnKoboToUsdtCents(
  ngnKobo: number,
  stablecoin: JuicywayStablecoin = 'USDT'
): Promise<{ usdtCents: number; rate: number; ngnAmount: number }> {
  const rate = await getNgnPerUsdt(stablecoin);
  const ngnMajor = ngnKobo / 100;
  const usdtMajor = ngnMajor / rate;
  // Round UP to nearest cent so merchant doesn't lose money
  const usdtCents = Math.ceil(usdtMajor * 100);

  logger.info({
    message: 'NGN→USDT conversion',
    stablecoin,
    ngnKobo,
    ngnMajor,
    rate,
    usdtMajor: usdtMajor.toFixed(6),
    usdtCents,
  });

  return { usdtCents, rate, ngnAmount: ngnMajor };
}

/** Clear rate cache (for testing) */
export function clearRateCache(): void {
  cachedRates.clear();
}
