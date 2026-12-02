import { z } from 'zod';

export const storefrontGuestInvoiceParamsSchema = z.object({
  id: z.string().uuid('Invalid order ID'),
});

export const storefrontGuestInvoiceQuerySchema = z.object({
  merchant_slug: z.string().trim().min(1, 'merchant_slug is required'),
  token: z.string().trim().min(1, 'token is required'),
});
