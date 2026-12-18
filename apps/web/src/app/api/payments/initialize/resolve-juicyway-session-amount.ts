import {
  convertNgnKoboToUsdtCents,
  type JuicywayStablecoin,
} from '@/lib/juicyway';

export interface ResolvedJuicywaySessionAmount {
  sessionAmount: number;
  conversionRate?: number;
}

/**
 * Resolves the minor-unit amount sent to Juicyway `/payment-sessions`.
 *
 * Juicyway treats amounts literally in the session currency, so crypto
 * sessions convert NGN kobo into the target stablecoin's cents using the
 * stablecoin-specific buy rate.
 */
export async function resolveJuicywaySessionAmount(params: {
  isCryptoPayment: boolean;
  amountInMinor: number;
  cryptoCurrency: JuicywayStablecoin;
}): Promise<ResolvedJuicywaySessionAmount> {
  if (!params.isCryptoPayment) {
    return { sessionAmount: params.amountInMinor };
  }

  const conversion = await convertNgnKoboToUsdtCents(
    params.amountInMinor,
    params.cryptoCurrency
  );

  return {
    sessionAmount: conversion.usdtCents,
    conversionRate: conversion.rate,
  };
}
