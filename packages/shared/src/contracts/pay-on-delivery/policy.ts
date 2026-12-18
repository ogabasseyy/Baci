import { z } from 'zod';
import {
  payOnDeliveryDestinationInputSchema,
  payOnDeliveryLocationModes,
} from './locations';

export const PAY_ON_DELIVERY_DECIMAL_PATTERN =
  /^(0|[1-9]\d{0,13})(\.\d{1,2})?$/;
export const PAY_ON_DELIVERY_CURRENCY_PATTERN = /^[A-Z]{3}$/;
export const PAY_ON_DELIVERY_MAX_CART_LINES = 50;

export const payOnDeliveryReasonCodes = [
  'POD_DISABLED',
  'POD_CART_ITEM_INELIGIBLE',
  'POD_PRODUCT_SUBTOTAL_BELOW_MINIMUM',
  'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
  'POD_CURRENCY_UNSUPPORTED',
  'POD_LOCATION_INELIGIBLE',
  'POD_CONFIGURATION_UNAVAILABLE',
] as const;

export type PayOnDeliveryReasonCode = (typeof payOnDeliveryReasonCodes)[number];

export const payOnDeliveryReasonCopy = {
  POD_DISABLED:
    'Pay on Delivery is currently unavailable. Choose another payment method.',
  POD_CART_ITEM_INELIGIBLE:
    "Pay on Delivery isn't available for one or more items in your cart.",
  POD_PRODUCT_SUBTOTAL_BELOW_MINIMUM:
    "Pay on Delivery isn't available because the item subtotal is below the minimum.",
  POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM:
    "Pay on Delivery isn't available because the item subtotal exceeds the maximum.",
  POD_CURRENCY_UNSUPPORTED: "Pay on Delivery isn't available in this currency.",
  POD_LOCATION_INELIGIBLE:
    "Pay on Delivery isn't available for this delivery location.",
  POD_CONFIGURATION_UNAVAILABLE:
    'Pay on Delivery is temporarily unavailable. Other payment methods still work.',
} as const satisfies Record<PayOnDeliveryReasonCode, string>;

export const payOnDeliveryTargetTypes = [
  'all',
  'product',
  'brand',
  'category',
] as const;

export type PayOnDeliveryTargetType = (typeof payOnDeliveryTargetTypes)[number];

export const payOnDeliveryRuleEffects = ['allow', 'deny'] as const;

export type PayOnDeliveryRuleEffect = (typeof payOnDeliveryRuleEffects)[number];

const decimalSchema = z.string().regex(PAY_ON_DELIVERY_DECIMAL_PATTERN);
const nullableDecimalSchema = decimalSchema.nullable();
const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PAY_ON_DELIVERY_CURRENCY_PATTERN);
const normalizedUuidSchema = z.uuid().transform((value) => value.toLowerCase());

export function comparePayOnDeliveryDecimals(
  left: string,
  right: string
): number {
  const [leftInt, leftFrac = ''] = left.split('.');
  const [rightInt, rightFrac = ''] = right.split('.');

  if (leftInt.length !== rightInt.length) {
    return leftInt.length < rightInt.length ? -1 : 1;
  }
  if (leftInt !== rightInt) {
    return leftInt < rightInt ? -1 : 1;
  }
  const normalizedLeft = leftFrac.padEnd(2, '0');
  const normalizedRight = rightFrac.padEnd(2, '0');
  if (normalizedLeft === normalizedRight) return 0;
  return normalizedLeft < normalizedRight ? -1 : 1;
}

export function validateSubtotalBounds(
  minimum: string | null,
  maximum: string | null,
  context: z.RefinementCtx
): void {
  if (
    minimum !== null &&
    maximum !== null &&
    comparePayOnDeliveryDecimals(minimum, maximum) > 0
  ) {
    context.addIssue({
      code: 'custom',
      path: ['maximumProductSubtotal'],
      message:
        'Maximum product subtotal must be greater than or equal to minimum.',
    });
  }
}

export const payOnDeliverySettingsSchema = z
  .strictObject({
    masterEnabled: z.boolean(),
    minimumProductSubtotal: nullableDecimalSchema,
    maximumProductSubtotal: nullableDecimalSchema,
    currency: currencySchema,
    locationMode: z.enum(payOnDeliveryLocationModes).default('all'),
    settingsVersion: z.number().int().positive(),
    activeAllowRuleCount: z.number().int().nonnegative(),
  })
  .superRefine((settings, context) => {
    validateSubtotalBounds(
      settings.minimumProductSubtotal,
      settings.maximumProductSubtotal,
      context
    );
  });

export type PayOnDeliverySettings = z.infer<typeof payOnDeliverySettingsSchema>;

export const payOnDeliveryRuleSchema = z
  .strictObject({
    id: normalizedUuidSchema,
    targetType: z.enum(payOnDeliveryTargetTypes),
    targetId: normalizedUuidSchema.nullable(),
    targetLabel: z.string().nullable(),
    isTargetValid: z.boolean(),
    effect: z.enum(payOnDeliveryRuleEffects),
    minimumProductSubtotal: nullableDecimalSchema,
    maximumProductSubtotal: nullableDecimalSchema,
    active: z.boolean(),
    rowVersion: z.number().int().positive(),
    updatedAt: z.string(),
  })
  .superRefine((rule, context) => {
    if (rule.targetType === 'all' && rule.targetId !== null) {
      context.addIssue({
        code: 'custom',
        path: ['targetId'],
        message: 'All-products rules cannot specify a target ID.',
      });
    }
    if (rule.targetType !== 'all' && rule.active && rule.targetId === null) {
      context.addIssue({
        code: 'custom',
        path: ['targetId'],
        message: 'Active target rules require a target ID.',
      });
    }
    if (
      rule.effect === 'deny' &&
      (rule.minimumProductSubtotal !== null ||
        rule.maximumProductSubtotal !== null)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['effect'],
        message: 'Deny rules cannot define subtotal bounds.',
      });
    }
    validateSubtotalBounds(
      rule.minimumProductSubtotal,
      rule.maximumProductSubtotal,
      context
    );
  });

export type PayOnDeliveryRule = z.infer<typeof payOnDeliveryRuleSchema>;

export const payOnDeliveryEligibilityItemInputSchema = z.strictObject({
  productId: normalizedUuidSchema,
  variantId: normalizedUuidSchema.nullable().optional(),
  offerId: normalizedUuidSchema.nullable().optional(),
  condition: z.string().trim().min(1).max(60).nullable().optional(),
  quantity: z.number().int().min(1).max(999),
  negotiatedPrice: z.number().finite().nonnegative().nullable().optional(),
});

export const payOnDeliveryEligibilityRequestSchema = z.strictObject({
  merchantId: normalizedUuidSchema.optional(),
  merchantSlug: z.string().trim().min(1).max(120).optional(),
  currency: currencySchema.optional(),
  discountAmount: z.number().finite().nonnegative().default(0),
  destination: payOnDeliveryDestinationInputSchema.optional(),
  items: z
    .array(payOnDeliveryEligibilityItemInputSchema)
    .min(1)
    .max(PAY_ON_DELIVERY_MAX_CART_LINES),
});

export type PayOnDeliveryEligibilityRequest = z.infer<
  typeof payOnDeliveryEligibilityRequestSchema
>;

export const payOnDeliveryGroupSummarySchema = z.strictObject({
  eligible: z.boolean(),
  reasonCode: z.enum(payOnDeliveryReasonCodes).nullable(),
  subtotal: decimalSchema,
  minimumProductSubtotal: nullableDecimalSchema,
  maximumProductSubtotal: nullableDecimalSchema,
  currency: currencySchema,
});

export type PayOnDeliveryGroupSummary = z.infer<
  typeof payOnDeliveryGroupSummarySchema
>;

export const payOnDeliveryEligibilityResultSchema = z.strictObject({
  eligible: z.boolean(),
  reasonCode: z.enum(payOnDeliveryReasonCodes).nullable(),
  locationEligible: z.boolean().optional(),
  ineligibleProductIds: z.array(normalizedUuidSchema),
  itemEligibility: z.record(z.string(), z.boolean()),
  podGroupSummary: payOnDeliveryGroupSummarySchema.nullable(),
});

export type PayOnDeliveryEligibilityResult = z.infer<
  typeof payOnDeliveryEligibilityResultSchema
>;

export const payOnDeliveryPolicy = {
  reasonCodes: payOnDeliveryReasonCodes,
  reasonCopy: payOnDeliveryReasonCopy,
  targetTypes: payOnDeliveryTargetTypes,
  ruleEffects: payOnDeliveryRuleEffects,
  settingsSchema: payOnDeliverySettingsSchema,
  ruleSchema: payOnDeliveryRuleSchema,
  eligibilityRequestSchema: payOnDeliveryEligibilityRequestSchema,
  eligibilityResultSchema: payOnDeliveryEligibilityResultSchema,
} as const;
