import { computeMerchantRates } from '@/lib/shipping/merchant-rates/compute-rates';
import type {
  ComputedMerchantRate,
  MerchantShippingRate,
} from '@/lib/shipping/merchant-rates/types';

export interface UniformZoneRate {
  selected: ComputedMerchantRate;
  amount: number;
}

function hasThresholdCrossing(
  zoneRates: readonly MerchantShippingRate[],
  low: number,
  high: number
): boolean {
  if (low >= high) return false;
  for (const rate of zoneRates) {
    for (const bound of [
      rate.minSubtotal,
      rate.maxSubtotal,
      rate.freeOverAmount,
    ]) {
      if (bound !== null && bound > low && bound <= high) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Resolves all active ship rates for `zoneId` that apply uniformly across
 * `[minSubtotal, maxSubtotal]`, grouped by distinct delivery window
 * (`deliveryMinDays:deliveryMaxDays`) and keeping the lowest eligible fee per
 * window so `sortOrder` never hides a cheaper checkout option while distinct
 * service windows (e.g. Standard vs Express) are both preserved.
 */
export function selectUniformZoneRates(
  eligibleShipRates: MerchantShippingRate[],
  zoneId: string,
  minSubtotal: number | null,
  maxSubtotal: number | null
): UniformZoneRate[] {
  let uniform: UniformZoneRate[] = [];

  if (minSubtotal === null || maxSubtotal === null) {
    const unconditional = eligibleShipRates.filter(
      (rate) => rate.conditionType === 'always' && rate.freeOverAmount === null
    );
    uniform = computeMerchantRates(unconditional, {
      zoneId,
      subtotal: 0,
    }).map((selected) => ({ selected, amount: selected.rate.baseAmount }));
  } else {
    const low = Math.min(minSubtotal, maxSubtotal);
    const high = Math.max(minSubtotal, maxSubtotal);
    const zoneRates = eligibleShipRates.filter(
      (rate) => rate.zoneId === zoneId
    );
    if (hasThresholdCrossing(zoneRates, low, high)) {
      return [];
    }

    const atLow = computeMerchantRates(eligibleShipRates, {
      zoneId,
      subtotal: low,
    });
    const atHigh = computeMerchantRates(eligibleShipRates, {
      zoneId,
      subtotal: high,
    });
    if (atLow.length === 0 || atLow.length !== atHigh.length) {
      return [];
    }

    const atLowById = new Map(atLow.map((item) => [item.rate.id, item]));
    for (const highItem of atHigh) {
      const lowItem = atLowById.get(highItem.rate.id);
      if (!lowItem || lowItem.amount !== highItem.amount) {
        return [];
      }
      uniform.push({ selected: lowItem, amount: lowItem.amount });
    }
  }

  const cheapestByWindow = new Map<string, UniformZoneRate>();
  for (const entry of uniform) {
    const minDays = entry.selected.rate.deliveryMinDays;
    const maxDays = entry.selected.rate.deliveryMaxDays;
    const windowKey = `${minDays ?? 'default'}:${maxDays ?? 'default'}`;
    const existing = cheapestByWindow.get(windowKey);
    if (!existing || entry.amount < existing.amount) {
      cheapestByWindow.set(windowKey, entry);
    }
  }

  return [...cheapestByWindow.values()];
}
