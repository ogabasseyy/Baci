import {
  type OxygenFormDraft,
  oxygenFormDraftSchema,
} from '@baci/shared/oxygen';
import { oxygenOrderPrefill } from './order-prefill';

export function oxygenLinkedCustomerPrefill(
  customer: {
    id: string;
    merchant_id?: string;
    user_id?: string | null;
    first_name?: string;
    last_name?: string;
    email?: string;
    date_of_birth?: string | null;
  } | null,
  owner: { userId: string; customerId: string; merchantId: string },
  orderPrefill: OxygenFormDraft['fields'],
  orderName?: string | null
): OxygenFormDraft['fields'] {
  if (
    !customer ||
    customer.id !== owner.customerId ||
    customer.user_id !== owner.userId ||
    customer.merchant_id !== owner.merchantId
  )
    return orderPrefill;
  const birthDate =
    oxygenFormDraftSchema.shape.fields.shape.date_of_birth.safeParse(
      customer.date_of_birth
    );
  const parts = orderName?.trim().split(/\s+/);
  // Pickup orders may only persist a full name. Avoid guessing compound names.
  const suggestName =
    parts?.length === 2 &&
    !customer.first_name?.trim() &&
    !customer.last_name?.trim() &&
    !orderPrefill.first_name &&
    !orderPrefill.last_name;
  return {
    ...oxygenOrderPrefill({
      shipping_address: {
        firstName: suggestName ? parts[0] : customer.first_name,
        lastName: suggestName ? parts[1] : customer.last_name,
      },
      customer_email: customer.email,
    }),
    ...(birthDate.success && birthDate.data
      ? { date_of_birth: birthDate.data }
      : {}),
    ...orderPrefill,
  };
}
