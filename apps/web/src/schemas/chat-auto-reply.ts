import { z } from 'zod';

/** Below this the assistant hands the conversation to a person. */
export const CHAT_AUTO_REPLY_MIN_CONFIDENCE = 0.6;
/** Longest customer text sent to a model; the rest is cut. */
export const CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH = 2000;
export const CHAT_AUTO_REPLY_MAX_LENGTH = 1600;

/** What the customer is doing, as the model reads their message. */
export const CHAT_AUTO_REPLY_INTENTS = [
  'discover',
  'recommend',
  'details',
  'add_to_cart',
  'other',
] as const;

/** Santa mode only: the same intents plus a Santa wish. */
export const CHAT_AUTO_REPLY_SANTA_INTENTS = [
  ...CHAT_AUTO_REPLY_INTENTS,
  'wish',
] as const;

export const ekaetteSpecTopics = [
  'MagSafe support',
  'SIM and eSIM support',
  'water resistance rating',
  'ports and connectors',
  'wireless connectivity',
  'battery and charging specifications',
  'camera specifications',
  'display specifications',
  'processor and memory specifications',
  'expandable storage support',
  'key technical specifications',
] as const;

export const chatSuggestionSchema = z.enum([
  'browse_phones',
  'compare_products',
  'pay_small_small',
  'repair_quote',
  'orders',
  'add_to_cart',
  'review_checkout',
]);
export type ChatSuggestion = z.infer<typeof chatSuggestionSchema>;

export const chatSpecHighlightSchema = z.object({
  productName: z.string().trim().min(1).max(120),
  productSlug: z.string().trim().min(1).max(160).optional(),
  topic: z.enum(ekaetteSpecTopics),
  summary: z.string().trim().min(1).max(700),
  source: z.string().trim().min(1).max(240),
});
export type ChatSpecHighlight = z.infer<typeof chatSpecHighlightSchema>;
export const chatSpecHighlightsListSchema = z
  .array(chatSpecHighlightSchema)
  .min(1)
  .max(3);

export const chatComparisonItemSchema = z.object({
  slug: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(120),
  brand: z.string().trim().min(1).max(80).optional(),
  priceLabel: z.string().trim().min(1).max(80),
  availability: z.enum(['in_stock', 'out_of_stock', 'check_options']),
  variantSummary: z.string().trim().min(1).max(180).optional(),
  specSummary: z.string().trim().min(1).max(280).optional(),
});
export type ChatComparisonItem = z.infer<typeof chatComparisonItemSchema>;

export const chatComparisonCardSchema = z.object({
  title: z.string().trim().min(1).max(120),
  items: z.array(chatComparisonItemSchema).min(2).max(3),
});
export type ChatComparisonCard = z.infer<typeof chatComparisonCardSchema>;

export const chatDeliveryQuoteOptionSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  price: z.number().finite().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  deliveryRange: z.string().trim().min(1).max(80).optional(),
  isPickup: z.boolean().optional(),
});
export type ChatDeliveryQuoteOption = z.infer<
  typeof chatDeliveryQuoteOptionSchema
>;

export const chatDeliveryQuoteSchema = z.object({
  state: z.string().trim().min(2).max(100),
  currency: z.string().regex(/^[A-Z]{3}$/),
  options: z.array(chatDeliveryQuoteOptionSchema).max(6),
  timelineNote: z.string().trim().min(1).max(240),
});
export type ChatDeliveryQuote = z.infer<typeof chatDeliveryQuoteSchema>;

/**
 * What the model must return; anything else counts as a failed attempt. The
 * intent is advisory: a missing or unknown one is dropped (the store then just
 * adds nothing extra) rather than failing an otherwise good reply.
 */
export const checkoutNameSchema = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
});

export const checkoutNameDecisionSchema = z.object({
  checkoutName: checkoutNameSchema.nullable(),
  shoppingQuestion: z.boolean().optional(),
  needsHuman: z.boolean().optional(),
});

export const chatAutoReplySchema = z.object({
  reply: z.string().trim().max(CHAT_AUTO_REPLY_MAX_LENGTH),
  confidence: z.number().min(0).max(1),
  needsHuman: z.boolean(),
  intent: z.enum(CHAT_AUTO_REPLY_INTENTS).optional().catch(undefined),
  suggestions: z.array(chatSuggestionSchema).max(2).optional().catch(undefined),
  researchTopic: z.enum(ekaetteSpecTopics).optional().catch(undefined),
  checkoutHelp: z.boolean().optional().catch(undefined),
  orderHelp: z.boolean().optional().catch(undefined),
  cartAdd: z.boolean().optional().catch(undefined),
  cartOptions: z
    .array(
      z.object({
        axis: z.string().trim().min(1).max(40),
        value: z.string().trim().min(1).max(80),
      })
    )
    .max(8)
    .optional()
    .catch(undefined),
  catalogCategory: z
    .enum(['smartphones', 'laptops', 'tablets'])
    .optional()
    .catch(undefined),
  cartProductQuery: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .catch(undefined),
  productSlugs: z.array(z.string().max(160)).max(3).optional().catch(undefined),
});

/**
 * The reply shape in Santa mode. Kept apart from the normal schema so a store
 * with Santa mode off never offers the model a "wish" intent. A wish is only
 * ever a claim by the model: the store still verifies every price.
 */
export const chatAutoReplySantaSchema = chatAutoReplySchema.extend({
  intent: z.enum(CHAT_AUTO_REPLY_SANTA_INTENTS).optional().catch(undefined),
});

export type ChatAutoReply = z.infer<typeof chatAutoReplySchema>;
