import {
  getPaystackDvaAccountNumberFromTransactions,
  selectPreferredOrderPaymentAccount,
} from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizePublicOrder } from '@/lib/public-fulfillment-sanitizer';
import { toOrderPaymentAccount } from '@/lib/storefront-customer-payment-account-adapter';
import { loadStorefrontCustomerPaymentAccounts } from '@/lib/storefront-customer-payment-accounts';
import { loadStorefrontCustomerTransactions } from '@/lib/storefront-customer-transactions';
import { fetchAuthenticatedDeliveryFlag } from './fetch-authenticated-delivery-flag';
import { fetchCustomerCanCancelFlag } from './fetch-customer-can-cancel-flag';
import { fetchOrderInventoryProof } from './fetch-inventory-proof';
import {
  fetchStorefrontOrderLedgerCredit,
  requiresStorefrontOrderLedgerCredit,
} from './fetch-storefront-order-ledger-credit';
import { mapOrderItemsWithRoutes } from './map-order-items-with-routes';

export interface AuthenticatedOrderExtrasInput {
  supabase: SupabaseClient;
  order: Record<string, unknown> & {
    id: string;
    merchant_id: string;
    order_number: string;
    shipping_fee: unknown;
    payment_status?: string | null;
    payment_method?: string | null;
    customer_id?: string | null;
    order_payment_accounts?: unknown;
  };
  token?: string | null;
  email?: string | null;
}

export async function buildAuthenticatedOrderResponse({
  supabase,
  order,
  token,
  email,
}: AuthenticatedOrderExtrasInput): Promise<
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; status: 500; error: string }
> {
  const paymentAccountsResult = await loadStorefrontCustomerPaymentAccounts(
    supabase,
    [order.id]
  );
  if (paymentAccountsResult.error) {
    console.error(
      '[API/Orders] Payment-account fetch error (session):',
      paymentAccountsResult.error
    );
    return {
      ok: false,
      status: 500,
      error: 'Failed to fetch payment accounts',
    };
  }

  const { data: items, error: itemsError } = await supabase
    .from('order_items')
    .select(
      `
        id,
        product_id,
        condition,
        image_url,
        variant_name,
        product_name:name,
        quantity,
        price,
        products:products!order_items_product_id_fkey (
          slug,
          gtin,
          category,
          categories:categories (
            name,
            slug
          )
        )
      `
    )
    .eq('order_id', order.id);

  if (itemsError) {
    console.error('[API/Orders] Items fetch error (session):', itemsError);
  }

  const isPaidOrder = order.payment_status?.trim().toLowerCase() === 'paid';
  const transactionsResult = isPaidOrder
    ? await loadStorefrontCustomerTransactions(supabase, [order.id])
    : { data: [], error: null };
  const { data: transactions, error: transactionsError } = transactionsResult;
  if (transactionsError) {
    console.error(
      '[API/Orders] Transaction fetch error (session):',
      transactionsError
    );
  }

  const {
    order_payment_accounts: _opa,
    customer_id: _cid,
    ...orderForResponse
  } = order;

  const [notificationDelivered, inventoryConfirmed, canCancel, ledgerCredit] =
    await Promise.all([
      fetchAuthenticatedDeliveryFlag(supabase, order.id),
      fetchOrderInventoryProof(
        supabase,
        order.id,
        token ?? null,
        email ?? null
      ),
      fetchCustomerCanCancelFlag(supabase, order.id),
      requiresStorefrontOrderLedgerCredit(order.payment_method)
        ? fetchStorefrontOrderLedgerCredit(supabase, order.id, {
            merchantId: order.merchant_id,
            customerId: order.customer_id,
          })
        : Promise.resolve({
            ok: true as const,
            walletLedgerUsed: 0,
            savingsLedgerUsed: 0,
            walletReversalCompleted: false,
            walletReversedCredit: 0,
          }),
    ]);

  if (!ledgerCredit.ok) {
    return {
      ok: false,
      status: 500,
      error: 'Failed to verify order store credit',
    };
  }

  return {
    ok: true,
    payload: sanitizePublicOrder({
      ...orderForResponse,
      wallet_ledger_used: ledgerCredit.walletLedgerUsed,
      savings_ledger_used: ledgerCredit.savingsLedgerUsed,
      wallet_reversal_completed: ledgerCredit.walletReversalCompleted,
      wallet_reversed_credit: ledgerCredit.walletReversedCredit,
      notification_delivered: notificationDelivered,
      inventory_confirmed: inventoryConfirmed,
      can_cancel: canCancel,
      shipping_cost: order.shipping_fee,
      short_id: order.order_number,
      items: mapOrderItemsWithRoutes(items || []),
      virtual_account:
        isPaidOrder && transactionsError
          ? null
          : selectPreferredOrderPaymentAccount(
              paymentAccountsResult.data.map(toOrderPaymentAccount),
              new Date(),
              {
                allowExpiredPaystackAccount: isPaidOrder,
                preferredPaystackAccountNumber: isPaidOrder
                  ? getPaystackDvaAccountNumberFromTransactions(transactions)
                  : null,
              }
            ) || null,
    }),
  };
}
