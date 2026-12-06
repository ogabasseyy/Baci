import type { PaymentChannel } from '@/lib/paystack-channels';

// 'bank_transfer' is deliberately excluded: Paystack's hosted pay-with-transfer
// channel bills at 1.5% + ₦100 (capped ₦2,000). Bank transfers are only offered
// through the dedicated-virtual-account branch (payment_type === 'dva'), which
// bills at 1% capped ₦300. 'apple_pay' and 'google_pay' are explicitly listed
// alongside 'card' so Paystack surfaces Apple Pay (Safari/iOS) and Google Pay
// (Chrome/Android) when enabled on the merchant's Paystack dashboard. Paystack
// requires 'card' whenever 'google_pay' is passed.
export const PAYSTACK_NIGERIAN_CHANNELS = [
  'card',
  'apple_pay',
  'google_pay',
  'bank',
  'ussd',
] as const satisfies readonly PaymentChannel[];

export const PAYSTACK_INTERNATIONAL_CHANNELS = [
  'card',
  'apple_pay',
  'google_pay',
] as const satisfies readonly PaymentChannel[];

type NigerianPaystackChannel = (typeof PAYSTACK_NIGERIAN_CHANNELS)[number];

interface PaystackChannelSelectionInput {
  billing_address?: {
    country?: string | null;
  } | null;
  channels?: string[];
}

function isNigerianCheckoutCountry(
  country: string | null | undefined
): boolean {
  const normalizedCountry = country?.trim().toUpperCase();
  return normalizedCountry === 'NG' || normalizedCountry === 'NIGERIA';
}

export function isNigerianPaystackCustomer(
  data: PaystackChannelSelectionInput,
  formattedCustomerPhone: string
): boolean {
  return (
    isNigerianCheckoutCountry(data.billing_address?.country) &&
    formattedCustomerPhone.startsWith('+234')
  );
}

export function getPaystackChannelsForCustomer(
  data: PaystackChannelSelectionInput,
  formattedCustomerPhone: string
): PaymentChannel[] {
  if (!isNigerianPaystackCustomer(data, formattedCustomerPhone)) {
    return [...PAYSTACK_INTERNATIONAL_CHANNELS];
  }

  const allowedNigerianChannels = [...PAYSTACK_NIGERIAN_CHANNELS];

  if (!data.channels?.length) {
    return allowedNigerianChannels;
  }

  const channels = data.channels.filter((channel): channel is PaymentChannel =>
    allowedNigerianChannels.includes(channel as NigerianPaystackChannel)
  );

  if (!channels.length) {
    return allowedNigerianChannels;
  }

  // Paystack rejects transaction initialization if 'google_pay' is sent without 'card'.
  if (channels.includes('google_pay') && !channels.includes('card')) {
    return ['card', ...channels];
  }

  return channels;
}
