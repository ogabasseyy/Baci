import { z } from 'zod';

/** `GET /api/insurance/policy/[orderId]` route params. */
export const orderPolicyRouteParamsSchema = z.object({
  orderId: z.uuid(),
});

/** Order id from the storefront insurance policy page route. */
export const insuranceOrderIdParamSchema = z.uuid();

/** `GET /api/insurance/policies` optional query params. */
export const insurancePoliciesQuerySchema = z.object({
  merchantId: z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }, z.uuid().optional()),
});
