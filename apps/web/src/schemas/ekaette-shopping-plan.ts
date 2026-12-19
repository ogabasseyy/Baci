import z from 'zod';
import { technicalTopic } from './ekaette-technical-topic';

const budget = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  amount: z.number().positive().max(1e9),
  exclusive: z.boolean(),
});

const target = z.strictObject({
  model: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[\p{L}\p{N} .+()-]+$/u),
  storage: z.array(z.number().int().min(16).max(16_384)).max(6),
  colors: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .min(2)
        .max(32)
        .regex(/^[\p{L} -]+$/u)
    )
    .max(6),
  conditions: z.array(z.enum(['new', 'used', 'open_box'])).max(3),
  reference: z.number().int().min(0).max(1).optional(),
  budget: budget.nullable().optional(),
  unverifiedRequirements: z.boolean().optional(),
  optionEvidence: z
    .strictObject({
      storage: z.string().trim().min(10).max(160).optional(),
      colors: z.string().trim().min(10).max(160).optional(),
      conditions: z.string().trim().min(10).max(160).optional(),
    })
    .optional(),
});

export const shoppingPlanSchema = z.strictObject({
  intent: z.enum([
    'lookup',
    'compare',
    'recommend',
    'clarify',
    'other',
    'advice',
    'discover',
    'recheck',
    'orders',
    'checkout',
    'checkout_help',
    'delivery',
    'payment_help',
    'handoff',
    'support',
    'cart',
    'offer',
  ]),
  // A soft preference from the planner, never a customer-selected option.
  // Soft preference between the requested models, never a SKU or permission to act.
  modelPreference: z.union([z.literal(0), z.literal(1), z.null()]).optional(),
  requirements: target
    .pick({ storage: true, colors: true, conditions: true })
    .partial()
    .optional(),
  clearRequirements: z
    .array(z.enum(['storage', 'colors', 'conditions']))
    .max(3)
    .optional(),
  continuesDecision: z.boolean().optional(),
  missingDecisionInput: z
    .enum(['candidates', 'budget', 'use', 'priority'])
    .optional(),
  technicalTopic: technicalTopic.optional(),
  technicalDiscussion: z.boolean().optional(),
  decisionNeed: z.string().trim().min(1).max(300).optional(),
  researchFocus: z
    .enum([
      'motion',
      'video',
      'optics',
      'endurance',
      'sustained',
      'screen',
      'compatibility',
    ])
    .optional(),
  buyingGoal: z
    .strictObject({
      use: z.enum([
        'savings',
        'everyday',
        'photo_library',
        'large_files',
        'offline',
        'cloud',
        'growth',
      ]),
      explain: z.boolean().optional(),
      preferredGB: z.number().int().min(16).max(16384).nullable(),
    })
    .optional(),
  selectionIndex: z.number().int().min(0).max(1).optional(),
  practicalAdvice: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .refine((text) => !/[\p{N}\p{Sc}<>[\]@:/\\—\r\n]|\.\S/u.test(text))
    .optional()
    .catch(undefined),
  checks: z
    .array(z.enum(['activation', 'battery', 'repairs', 'network', 'hardware']))
    .min(1)
    .max(3)
    .optional(),
  targets: z.array(target).max(2),
  budget: budget.nullable(),
  paymentQuestion: z.literal('wallet_activity').optional(),
  journey: z
    .strictObject({
      situation: z.enum([
        'save_first',
        'no_credit',
        'need_now',
        'compare_plans',
        'compare_methods',
        'credit_information',
        'flexible_budget',
        'instalments',
      ]),
      creditUpdate: z.enum(['unchanged', 'decline', 'accept']),
    })
    .optional(),
  priority: z
    .enum([
      'price',
      'stock',
      'storage',
      'camera',
      'battery',
      'performance',
      'expandable_storage',
      'display',
      'sim',
      'water_resistance',
      'specs',
    ])
    .nullable(),
  unverifiedRequirements: z.boolean().optional(),
});

export type ShoppingPlan = z.infer<typeof shoppingPlanSchema>;
