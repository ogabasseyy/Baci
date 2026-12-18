// Matches negotiation_requests.counter_offer (numeric(12,2)).
export const negotiationCounterAmountLimits = {
  maxAmount: 9_999_999_999.99,
  fractionDigits: 2,
} as const;
