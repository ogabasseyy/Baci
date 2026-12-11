import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';

export function isDecemberInLagos(now: Date): boolean {
  return getSantaHolidayState(now).phase !== 'off';
}

type SantaMerchant = {
  merchantId: string;
  santaTenantMerchantId: string | undefined;
  env?: NodeJS.ProcessEnv;
};

export function isSantaMerchantEnabled(input: SantaMerchant): boolean {
  const env = input.env ?? process.env;
  return (
    env.EKAETTE_CHATWOOT_SANTA_ENABLED === 'true' &&
    input.santaTenantMerchantId !== undefined &&
    input.santaTenantMerchantId === input.merchantId
  );
}

/** Outside wish season, the assistant handles ordinary enquiries. */
export function isSantaModeActive(
  input: SantaMerchant & { now?: Date }
): boolean {
  return (
    isSantaMerchantEnabled(input) &&
    getSantaHolidayState(input.now).phase === 'wishes'
  );
}
