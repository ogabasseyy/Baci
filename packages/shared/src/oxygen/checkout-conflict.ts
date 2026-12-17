import { z } from 'zod';

export const openOxygenCheckoutOrderSchema = z.object({
  orderId: z.uuid(),
  orderNumber: z.string(),
  total: z.coerce.number(),
  currency: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  stage: z.string().nullable().optional(),
  canCancel: z.boolean().optional(),
});

export type OpenOxygenCheckoutOrder = z.infer<
  typeof openOxygenCheckoutOrderSchema
> & {
  /** Local dialog context, never accepted from the RPC. */ previousOrderNumber?: string;
};

export type OpenOxygenConflictChoice =
  | 'resume'
  | 'cancel_and_continue'
  | 'keep';
