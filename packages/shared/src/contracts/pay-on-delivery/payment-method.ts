import { z } from 'zod';

const aliases = ['pod', 'pay_on_delivery'] as const;

export type PayOnDeliveryPaymentMethodAlias = (typeof aliases)[number];

export const payOnDeliveryPaymentMethod = {
  aliases,
  canonical: 'pay_on_delivery' as const,
  schema: z.enum(aliases),
  normalize(value: unknown): 'pay_on_delivery' | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim().toLowerCase();
    return aliases.includes(trimmed as PayOnDeliveryPaymentMethodAlias)
      ? 'pay_on_delivery'
      : null;
  },
  isPayOnDelivery(value: unknown): boolean {
    return this.normalize(value) !== null;
  },
};
