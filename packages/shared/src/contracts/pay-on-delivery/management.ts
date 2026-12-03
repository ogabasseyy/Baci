import { z } from 'zod';
import {
  PAY_ON_DELIVERY_COUNTRY_CODE_PATTERN,
  PAY_ON_DELIVERY_MAX_LOCATIONS,
  payOnDeliveryLocationInputSchema,
  payOnDeliveryLocationModes,
  payOnDeliveryLocationSchema,
  payOnDeliveryShippingZoneOptionSchema,
} from './locations';
import {
  PAY_ON_DELIVERY_CURRENCY_PATTERN,
  PAY_ON_DELIVERY_DECIMAL_PATTERN,
  type PayOnDeliveryRule,
  payOnDeliveryRuleEffects,
  payOnDeliveryRuleSchema,
  payOnDeliverySettingsSchema,
  payOnDeliveryTargetTypes,
  validateSubtotalBounds,
} from './policy';

const normalizedUuid = z.uuid().transform((value) => value.toLowerCase());
const nullableUuid = normalizedUuid.nullable();
const decimal = z.string().regex(PAY_ON_DELIVERY_DECIMAL_PATTERN);
const nullableDecimal = decimal.nullable();
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PAY_ON_DELIVERY_CURRENCY_PATTERN);

export const payOnDeliverySettingsPatchSchema = z
  .strictObject({
    merchantId: normalizedUuid.optional(),
    expectedSettingsVersion: z.number().int().positive(),
    enabled: z.boolean(),
    minimumProductSubtotal: nullableDecimal,
    maximumProductSubtotal: nullableDecimal,
    currency: currency.optional(),
    locationMode: z.enum(payOnDeliveryLocationModes).optional(),
    locations: z
      .array(payOnDeliveryLocationInputSchema)
      .max(PAY_ON_DELIVERY_MAX_LOCATIONS)
      .optional(),
  })
  .superRefine((value, context) => {
    validateSubtotalBounds(
      value.minimumProductSubtotal,
      value.maximumProductSubtotal,
      context
    );
  });

export type PayOnDeliverySettingsPatch = z.infer<
  typeof payOnDeliverySettingsPatchSchema
>;

export const payOnDeliveryRuleUpsertSchema = z
  .strictObject({
    merchantId: normalizedUuid.optional(),
    expectedSettingsVersion: z.number().int().positive(),
    ruleId: nullableUuid.default(null),
    expectedRowVersion: z.number().int().nonnegative().default(0),
    targetType: z.enum(payOnDeliveryTargetTypes),
    targetId: nullableUuid.default(null),
    effect: z.enum(payOnDeliveryRuleEffects),
    minimumProductSubtotal: nullableDecimal.default(null),
    maximumProductSubtotal: nullableDecimal.default(null),
    active: z.boolean().default(true),
  })
  .superRefine((value, context) => {
    if (value.targetType === 'all' && value.targetId !== null) {
      context.addIssue({
        code: 'custom',
        path: ['targetId'],
        message: 'All-products rules cannot specify a target ID.',
      });
    }
    if (value.targetType !== 'all' && value.active && value.targetId === null) {
      context.addIssue({
        code: 'custom',
        path: ['targetId'],
        message: 'Active target rules require a target ID.',
      });
    }
    if (
      value.effect === 'deny' &&
      (value.minimumProductSubtotal !== null ||
        value.maximumProductSubtotal !== null)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['effect'],
        message: 'Deny rules cannot specify subtotal bounds.',
      });
    }
    validateSubtotalBounds(
      value.minimumProductSubtotal,
      value.maximumProductSubtotal,
      context
    );
  });

export type PayOnDeliveryRuleUpsert = z.infer<
  typeof payOnDeliveryRuleUpsertSchema
>;

export const payOnDeliveryRuleDeleteSchema = z.strictObject({
  merchantId: normalizedUuid.optional(),
  ruleId: normalizedUuid,
  expectedSettingsVersion: z.number().int().positive(),
  expectedRowVersion: z.number().int().positive(),
});

export type PayOnDeliveryRuleDelete = z.infer<
  typeof payOnDeliveryRuleDeleteSchema
>;

export const payOnDeliverySelectorQuerySchema = z.strictObject({
  merchantId: normalizedUuid.optional(),
  targetType: z.enum(['product', 'brand', 'category']),
  search: z.string().trim().max(100).default(''),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export type PayOnDeliverySelectorQuery = z.infer<
  typeof payOnDeliverySelectorQuerySchema
>;

export const payOnDeliverySelectorItemSchema = z.strictObject({
  id: normalizedUuid,
  label: z.string(),
  subtitle: z.string().nullable(),
  isActive: z.boolean(),
});

export type PayOnDeliverySelectorItem = z.infer<
  typeof payOnDeliverySelectorItemSchema
>;

export const payOnDeliverySelectorResponseSchema = z.strictObject({
  items: z.array(payOnDeliverySelectorItemSchema),
});

export const payOnDeliveryManagementStateSchema = z.strictObject({
  settings: payOnDeliverySettingsSchema,
  rules: z.array(payOnDeliveryRuleSchema),
  locations: z.array(payOnDeliveryLocationSchema).default([]),
  shippingZones: z.array(payOnDeliveryShippingZoneOptionSchema).default([]),
  merchantCountryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PAY_ON_DELIVERY_COUNTRY_CODE_PATTERN)
    .default('NG'),
});

export type PayOnDeliveryManagementState = z.infer<
  typeof payOnDeliveryManagementStateSchema
>;

export interface AllowAllPayOnDeliveryRuleInput {
  ruleId: string | null;
  expectedRowVersion: number;
  targetType: 'all';
  targetId: null;
  effect: 'allow';
  minimumProductSubtotal: null;
  maximumProductSubtotal: null;
  active: true;
}

/**
 * Builds the upsert payload for the quick "Allow all products" action.
 * Reuses an active all-products rule (for example, an active all-products deny
 * rule) before falling back to any inactive all-products rule so the unique
 * active-target index never rejects the update.
 */
export function buildAllowAllPayOnDeliveryRuleInput(
  rules: readonly Pick<
    PayOnDeliveryRule,
    'id' | 'targetType' | 'active' | 'rowVersion'
  >[]
): AllowAllPayOnDeliveryRuleInput {
  const existingAllRule =
    rules.find((rule) => rule.targetType === 'all' && rule.active) ??
    rules.find((rule) => rule.targetType === 'all') ??
    null;

  return {
    ruleId: existingAllRule?.id ?? null,
    expectedRowVersion: existingAllRule?.rowVersion ?? 0,
    targetType: 'all',
    targetId: null,
    effect: 'allow',
    minimumProductSubtotal: null,
    maximumProductSubtotal: null,
    active: true,
  };
}

export const payOnDeliveryManagement = {
  settingsPatchSchema: payOnDeliverySettingsPatchSchema,
  ruleUpsertSchema: payOnDeliveryRuleUpsertSchema,
  ruleDeleteSchema: payOnDeliveryRuleDeleteSchema,
  selectorQuerySchema: payOnDeliverySelectorQuerySchema,
  selectorItemSchema: payOnDeliverySelectorItemSchema,
  selectorResponseSchema: payOnDeliverySelectorResponseSchema,
  stateResponseSchema: payOnDeliveryManagementStateSchema,
} as const;
