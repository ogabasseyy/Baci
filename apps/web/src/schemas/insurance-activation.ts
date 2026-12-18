import { z } from 'zod';
import { strictPastDateOnlySchema } from '@/schemas/order-confirm';

export const activateInsuranceSchema = z.object({
  orderId: z.uuid('Invalid order ID'),
  orderItemId: z.uuid('Invalid order item ID'),
  gender: z.enum(['Male', 'Female']),
  dateOfBirth: strictPastDateOnlySchema,
  imei: z.string().trim().min(5).max(64).optional(),
  serialNumber: z.string().trim().min(4).max(128).optional(),
  deviceColor: z.string().trim().min(1).max(64).optional(),
  deviceMake: z.string().trim().min(1).max(128).optional(),
  deviceModel: z.string().trim().min(1).max(128).optional(),
  deviceType: z.enum(['Phone', 'Laptop', 'Others']).optional(),
});

export type ActivateInsuranceInput = z.infer<typeof activateInsuranceSchema>;
