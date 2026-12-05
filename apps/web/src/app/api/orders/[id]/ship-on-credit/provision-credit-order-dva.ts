import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { persistPaystackDvaAssignment } from '@/lib/payments/persist-paystack-dva-assignment';
import { generatePaymentAccount } from '@/lib/paystack';
import { getCreditOrderDvaExpiry } from './get-credit-order-dva-expiry';
import { isReusableCreditOrderAccount } from './is-reusable-credit-order-account';
import { toCreditOrderCustomerName } from './to-credit-order-customer-name';
import { toCreditOrderVirtualAccount } from './to-credit-order-virtual-account';

interface ProvisionCreditOrderDvaInput {
  customerEmail: string | null;
  customerName: string | null;
  orderId: string;
  paymentDueDate?: string | null;
  supabase: SupabaseClient;
  now?: Date;
  signal?: AbortSignal;
  reuseOnly?: boolean;
}

export async function provisionCreditOrderDva({
  customerEmail,
  customerName,
  orderId,
  paymentDueDate,
  supabase,
  now,
  signal,
  reuseOnly = false,
}: ProvisionCreditOrderDvaInput) {
  const normalizedEmail = customerEmail?.trim();
  if (!normalizedEmail) {
    logger.warn({
      message: 'Cannot create DVA for credit order without customer email',
      orderId,
      ...(signal && { signal }),
    });
    return null;
  }

  try {
    if (reuseOnly) {
      return await readCreditOrderDva(supabase, orderId, normalizedEmail);
    }
    const name = toCreditOrderCustomerName(customerName);
    const dvaResult = await generatePaymentAccount({
      email: normalizedEmail,
      firstName: name.firstName,
      lastName: name.lastName,
      phone: '',
      orderId,
    });

    if (!dvaResult.success) {
      return null;
    }

    const persistenceFailure = await persistPaystackDvaAssignment(supabase, {
      accountName: dvaResult.data.account_name,
      accountNumber: dvaResult.data.account_number,
      bankName: dvaResult.data.bank_name,
      customerEmail: normalizedEmail,
      expiresAt: getCreditOrderDvaExpiry(paymentDueDate, now),
      orderId,
    });

    if (!persistenceFailure) {
      return toCreditOrderVirtualAccount(dvaResult.data);
    }

    const existing = await readCreditOrderDva(supabase, orderId);
    if (existing) {
      logger.info({
        message:
          'Order payment account already exists, treating as idempotent success',
        orderId,
      });
      return existing;
    }

    logger.warn({
      message:
        'Optional credit-order payment account persistence failed after shipping transition',
      orderId,
    });
  } catch (error) {
    logger.warn({
      message: 'Could not create DVA for credit order',
      error,
    });
  }

  return null;
}

async function readCreditOrderDva(
  supabase: SupabaseClient,
  orderId: string,
  expectedEmail?: string
) {
  const query = supabase
    .from('order_payment_accounts')
    .select(
      'account_number, bank_name, account_name, assignment_customer_email, assignment_customer_email_source, assigned_at, created_at, expires_at, provider'
    )
    .eq('order_id', orderId)
    .eq('provider', 'paystack');
  const { data: account, error } = await query
    .order('assigned_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn({
      message:
        'Optional credit-order payment account lookup failed after shipping transition',
      error,
      orderId,
    });
    return null;
  }
  if (!account || !isReusableCreditOrderAccount(account)) return null;
  if (
    expectedEmail &&
    (account.assignment_customer_email_source !== 'verified' ||
      account.assignment_customer_email?.trim().toLowerCase() !==
        expectedEmail.toLowerCase())
  ) {
    return null;
  }
  return toCreditOrderVirtualAccount(account);
}
