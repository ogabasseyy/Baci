import { paystackMinorIntSchema } from '@/schemas/paystack-verification-numbers';

/**
 * Parses a Paystack minor-unit integer (number or canonical digit string)
 * and returns `undefined` when invalid.
 */
export function normalizePaystackMinorInt(value: unknown): number | undefined {
  const parsed = paystackMinorIntSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Returns a shallow copy of `raw` with minor-unit integer strings normalized to
 * JavaScript safe integers on `amount`, `requested_amount`, `fees`, and
 * `fees_split` shares.
 */
export function normalizePaystackMoneyRecord<T extends Record<string, unknown>>(
  raw: T
): T {
  const amount = normalizePaystackMinorInt(raw.amount);
  const requestedAmount = normalizePaystackMinorInt(raw.requested_amount);
  const fees = normalizePaystackMinorInt(raw.fees);

  let feesSplit = raw.fees_split;
  if (
    feesSplit !== null &&
    typeof feesSplit === 'object' &&
    !Array.isArray(feesSplit)
  ) {
    const splitRecord = feesSplit as Record<string, unknown>;
    const paystackShare = normalizePaystackMinorInt(splitRecord.paystack);
    const integrationShare = normalizePaystackMinorInt(splitRecord.integration);
    const subaccountShare = normalizePaystackMinorInt(splitRecord.subaccount);
    feesSplit = {
      ...splitRecord,
      ...(paystackShare !== undefined ? { paystack: paystackShare } : {}),
      ...(integrationShare !== undefined
        ? { integration: integrationShare }
        : {}),
      ...(subaccountShare !== undefined ? { subaccount: subaccountShare } : {}),
    };
  }

  return {
    ...raw,
    ...(amount !== undefined ? { amount } : {}),
    ...(requestedAmount !== undefined
      ? { requested_amount: requestedAmount }
      : {}),
    ...(fees !== undefined ? { fees } : {}),
    ...(feesSplit !== undefined ? { fees_split: feesSplit } : {}),
  };
}

/**
 * Normalizes minor-unit money fields directly onto `record` in-place so
 * stored DB `gateway_response` objects expose safe integers consistently.
 */
export function normalizePaystackMoneyFieldsInPlace(
  record: Record<string, unknown>
): void {
  const normalized = normalizePaystackMoneyRecord(record);
  for (const key of [
    'amount',
    'requested_amount',
    'fees',
    'fees_split',
  ] as const) {
    if (normalized[key] !== undefined) {
      record[key] = normalized[key];
    }
  }
}
