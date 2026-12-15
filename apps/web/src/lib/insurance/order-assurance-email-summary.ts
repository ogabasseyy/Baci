interface AssuranceEmailItemLike {
  name?: string | null;
  price?: number | string | null;
  quantity?: number | null;
  has_assurance?: boolean | null;
  assurance_fee?: number | string | null;
}

export interface OrderAssuranceEmailSummary {
  hasAssurance?: boolean;
  assuranceFee?: number;
  insuredItems?: string[];
  assuranceHubUrl?: string;
}

function toFiniteMoney(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Extracts itemized Ogabassey Assurance email props when an order contains
 * assured items. Returns an empty object for standard orders so existing
 * email payloads remain unchanged.
 */
export function summarizeOrderAssuranceForEmail(
  orderItems: readonly AssuranceEmailItemLike[] | null | undefined,
  merchantUrl: string
): OrderAssuranceEmailSummary {
  if (!orderItems || orderItems.length === 0) {
    return {};
  }

  let totalFee = 0;
  const insuredItems: string[] = [];

  for (const item of orderItems) {
    const fee = toFiniteMoney(item.assurance_fee);
    const hasAssurance = item.has_assurance === true || fee > 0;
    if (!hasAssurance) {
      continue;
    }

    const name = item.name?.trim();
    if (name) {
      insuredItems.push(name);
    }

    if (fee > 0) {
      totalFee += fee;
    } else {
      const price = toFiniteMoney(item.price);
      const qty = Math.max(1, Math.trunc(Number(item.quantity) || 1));
      if (price > 0) {
        totalFee += Math.round(price * qty * 0.05);
      }
    }
  }

  if (insuredItems.length === 0 && totalFee === 0) {
    return {};
  }

  return {
    hasAssurance: true,
    assuranceFee: totalFee > 0 ? totalFee : undefined,
    insuredItems,
    assuranceHubUrl: `${merchantUrl.replace(/\/$/, '')}/account/assurance`,
  };
}
