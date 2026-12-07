import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const payForMeOxygenItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.coerce.number().int().positive(),
  price: z.coerce.number().nonnegative(),
  image_url: z.string().nullable().optional(),
});

const payForMeOxygenContextRowSchema = z.object({
  is_pay_for_me: z.literal(true),
  requester_display_name: z.string().nullable().optional(),
  order_id: z.string().optional(),
  order_number: z.string().nullable().optional(),
  merchant_id: z.string().optional(),
  customer_id: z.string().nullable().optional(),
  payment_method: z.string().optional(),
  payment_status: z.string().optional(),
  shipping_status: z.string().nullable().optional(),
  cancelled_at: z.string().nullable().optional(),
  currency: z.string().optional(),
  subtotal: z.coerce.number().optional(),
  shipping_fee: z.coerce.number().optional(),
  tax_amount: z.coerce.number().optional(),
  total: z.coerce.number().optional(),
  amount_paid: z.coerce.number().optional(),
  wallet_amount_used: z.coerce.number().optional(),
  items: z.array(payForMeOxygenItemSchema).optional(),
  pay_for_me_token: z.string().min(1).nullable().optional(),
});

export type PayForMeOxygenContext = z.infer<
  typeof payForMeOxygenContextRowSchema
>;

export async function readPayForMeOxygenContext(
  client: Pick<SupabaseClient, 'rpc'> | Partial<Pick<SupabaseClient, 'rpc'>>,
  orderId: string
): Promise<
  | { ok: true; data: PayForMeOxygenContext | null }
  | { ok: false; error: { message?: string } }
> {
  if (typeof client.rpc !== 'function') {
    return { ok: true, data: null };
  }
  const { data, error } = await client.rpc('get_pay_for_me_oxygen_context', {
    p_order_id: orderId,
  });
  if (error) {
    return { ok: false, error };
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') {
    return { ok: true, data: null };
  }
  const parsed = payForMeOxygenContextRowSchema.safeParse(row);
  if (!parsed.success) {
    return { ok: true, data: null };
  }
  return { ok: true, data: parsed.data };
}
