export const PAYMENT_CHANNELS = [
  'card',
  'apple_pay',
  'google_pay',
  'bank',
  'ussd',
  'qr',
  'mobile_money',
  'bank_transfer',
] as const;

export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

export function isValidChannel(channel: string): channel is PaymentChannel {
  return PAYMENT_CHANNELS.includes(channel as PaymentChannel);
}
