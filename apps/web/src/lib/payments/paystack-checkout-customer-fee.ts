import { classifyPaystackSettlementCollection } from './classify-paystack-settlement-collection';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseKobo(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

// Only the bound checkout resolver and database completion fence certify
// this top-level field. Paystack's gross receipt remains intact.
export function readPaystackCheckoutCustomerFeeMinor(
  response: Record<string, unknown>
): number {
  const fee = response.baci_paystack_checkout_customer_fee_minor;
  const charged = response.amount;
  const principal = response.requested_amount;
  return typeof fee === 'number' &&
    Number.isSafeInteger(fee) &&
    fee > 0 &&
    fee === response.fees &&
    typeof charged === 'number' &&
    Number.isSafeInteger(charged) &&
    typeof principal === 'number' &&
    Number.isSafeInteger(principal) &&
    principal > 0 &&
    charged - principal === fee
    ? fee
    : 0;
}

/**
 * Verifies an unbound Paystack checkout surcharge receipt without restricting
 * channel (regular checkout supports card, bank_transfer, ussd, etc.).
 */
export function readVerifiedPaystackCustomerFeeMinor(
  response: Record<string, unknown>,
  expectedReference?: string
): number {
  if (response.status !== 'success') {
    return 0;
  }
  if (
    expectedReference !== undefined &&
    (typeof expectedReference !== 'string' ||
      expectedReference.length === 0 ||
      response.reference !== expectedReference)
  ) {
    return 0;
  }
  if (
    typeof response.currency !== 'string' ||
    response.currency.trim().toUpperCase() !== 'NGN'
  ) {
    return 0;
  }

  const amount = response.amount;
  const requestedAmount = response.requested_amount;
  const fees = response.fees;
  if (
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    typeof requestedAmount !== 'number' ||
    !Number.isSafeInteger(requestedAmount) ||
    typeof fees !== 'number' ||
    !Number.isSafeInteger(fees) ||
    requestedAmount <= 0 ||
    fees <= 0 ||
    amount <= requestedAmount ||
    amount - requestedAmount !== fees
  ) {
    return 0;
  }

  if ('subaccount' in response || 'fees_split' in response) {
    const collection = classifyPaystackSettlementCollection(response);
    if (collection.mode === 'unknown') {
      return 0;
    }
    if (
      collection.mode === 'direct_split' &&
      (collection.amountKobo !== amount ||
        collection.subaccountShareKobo + collection.integrationShareKobo >
          requestedAmount)
    ) {
      return 0;
    }
    if (
      collection.mode === 'integration' &&
      response.fees_split !== null &&
      response.fees_split !== undefined
    ) {
      const feesSplit = asRecord(response.fees_split);
      if (!feesSplit) {
        return 0;
      }
      const subaccountShareKobo = parseKobo(feesSplit.subaccount);
      if (subaccountShareKobo !== 0) {
        return 0;
      }
      if (
        feesSplit.integration !== undefined &&
        feesSplit.integration !== null
      ) {
        const integrationShareKobo = parseKobo(feesSplit.integration);
        if (
          integrationShareKobo === null ||
          subaccountShareKobo + integrationShareKobo > requestedAmount
        ) {
          return 0;
        }
        if (feesSplit.paystack !== undefined && feesSplit.paystack !== null) {
          const paystackShareKobo = parseKobo(feesSplit.paystack);
          if (
            paystackShareKobo === null ||
            subaccountShareKobo + integrationShareKobo + paystackShareKobo !==
              amount
          ) {
            return 0;
          }
        }
      }
    }
  }

  return fees;
}

/**
 * Strips any untrusted fee marker and stamps `baci_paystack_checkout_customer_fee_minor`
 * only when the verified Paystack surcharge invariants hold.
 */
export function certifyUnboundPaystackCustomerFee(
  response: Record<string, unknown>,
  expectedReference?: string
): number {
  delete response.baci_paystack_checkout_customer_fee_minor;
  const fee = readVerifiedPaystackCustomerFeeMinor(response, expectedReference);
  if (fee > 0) {
    response.baci_paystack_checkout_customer_fee_minor = fee;
  }
  return fee;
}
