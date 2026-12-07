import {
  sumActiveSavingsLedgerCredit,
  summarizeWalletLedgerCredit,
} from '@baci/shared/lib';
import { isAuthSessionMissingError } from '@supabase/supabase-js';
import { notFound } from 'next/navigation';
import { CheckoutStepCard } from '@/components/storefront/ogabassey/pages/checkout/components/CheckoutStepCard';
import { CheckoutPage } from '@/components/storefront/ogabassey/pages/checkout-page';
import { readOxygenCustomerPrefill } from '@/lib/payments/oxygen/customer-prefill';
import { readOxygenHostedOrigins } from '@/lib/payments/oxygen/oxygen-hosted-origins';
import { readPayForMeOxygenContext } from '@/lib/payments/oxygen/pay-for-me-oxygen-context';
import { createClient } from '@/lib/supabase/server';
import {
  getOxygenOrderNetPayable,
  isOxygenPreGatewayStatus,
  oxygenCheckoutOrderSchema,
} from '@/schemas/oxygen-checkout-order';
import { oxygenCustomerPrefillSchema } from '@/schemas/oxygen-customer-prefill';
import { OxygenApplicationDialog } from './OxygenApplicationDialog';
import { OxygenMobileOrderSummary } from './OxygenMobileOrderSummary';
import { OxygenOrderConfirmationRedirect } from './OxygenOrderConfirmationRedirect';
import { OxygenRecoverySignIn } from './OxygenRecoverySignIn';
import { OxygenSavedOrderSummary } from './OxygenSavedOrderSummary';
import {
  ownsOxygenCheckoutOrder,
  readOwnedOxygenCustomerId,
} from './oxygen-checkout-ownership';
import { oxygenOrderItemImage } from './oxygen-order-item-image';

/** Resume the owned, persisted order inside the existing storefront checkout. */
export async function OxygenStorefrontCheckout({
  orderId,
  merchantId,
  merchantSlug,
}: {
  orderId: string;
  merchantId: string;
  merchantSlug: string;
}) {
  const client = await createClient();
  const {
    data: { user },
    error: authError,
  } = await client.auth.getUser();
  if (authError && (!isAuthSessionMissingError(authError) || user)) {
    return (
      <main className="mx-auto w-full max-w-lg px-4 py-8">
        <p role="alert">We couldn’t confirm your sign-in. Please try again.</p>
        <a
          href={`/${encodeURIComponent(merchantSlug)}/checkout?oxygenOrderId=${encodeURIComponent(orderId)}`}
        >
          Try again
        </a>
      </main>
    );
  }
  if (!user) return <OxygenRecoverySignIn merchantSlug={merchantSlug} />;
  const { selfie: selfieOrigins, hosted: hostedOrigins } =
    readOxygenHostedOrigins();
  const pfmResult = await readPayForMeOxygenContext(client, orderId);
  if (!pfmResult.ok) {
    return (
      <section
        aria-label="Oxygen payment context unavailable"
        className="mx-auto max-w-lg rounded-2xl border border-store-border bg-store-background p-6 text-center space-y-3"
      >
        <h2 className="text-lg font-bold text-store-background-text">
          Unable to verify payment details
        </h2>
        <p className="text-sm text-store-background-text/70">
          We couldn&apos;t load your payment context right now. Please refresh
          this page to continue safely.
        </p>
      </section>
    );
  }
  const pfmData = pfmResult.data;
  const isPayForMeClaimedOrder = Boolean(pfmData?.is_pay_for_me);
  const payForMeRequesterName =
    isPayForMeClaimedOrder && pfmData?.requester_display_name
      ? pfmData.requester_display_name
      : null;

  let customerId: string | null = null;
  let parsedOrder: ReturnType<typeof oxygenCheckoutOrderSchema.safeParse>;

  if (
    isPayForMeClaimedOrder &&
    pfmData?.order_id &&
    pfmData.merchant_id &&
    pfmData.customer_id
  ) {
    if (
      pfmData.merchant_id !== merchantId ||
      pfmData.payment_method !== 'oxygen'
    ) {
      notFound();
    }
    customerId = pfmData.customer_id;
    parsedOrder = oxygenCheckoutOrderSchema.safeParse({
      id: pfmData.order_id,
      merchant_id: pfmData.merchant_id,
      customer_id: pfmData.customer_id,
      payment_method: pfmData.payment_method,
      payment_status: pfmData.payment_status ?? 'unpaid',
      customer_name: null,
      customer_email: null,
      currency: pfmData.currency ?? 'NGN',
      subtotal: pfmData.subtotal ?? 0,
      shipping_fee: pfmData.shipping_fee ?? 0,
      tax_amount: pfmData.tax_amount ?? 0,
      total: pfmData.total ?? 0,
      amount_paid: pfmData.amount_paid ?? 0,
      wallet_amount_used: pfmData.wallet_amount_used ?? 0,
      order_items: (pfmData.items ?? []).map((item) => ({
        id: item.id,
        name: item.name,
        image_url: item.image_url ?? null,
        quantity: item.quantity,
        price: item.price,
        products: null,
      })),
    });
    if (!parsedOrder.success) notFound();
  } else {
    customerId = await readOwnedOxygenCustomerId(
      client,
      orderId,
      merchantId,
      user.id
    );
    if (!customerId) notFound();
    const { data, error } = await client
      .from('orders')
      .select(
        'id, merchant_id, customer_id, payment_method, payment_status, customers!orders_customer_id_fkey1!inner(id, merchant_id, user_id), customer_name, customer_email, currency, subtotal, shipping_fee, tax_amount, total, amount_paid, wallet_amount_used, order_items(id, name, image_url, quantity, price, products:products!order_items_product_id_fkey(images))'
      )
      .eq('id', orderId)
      .eq('merchant_id', merchantId)
      .eq('customer_id', customerId)
      .eq('payment_method', 'oxygen')
      .eq('customers.user_id', user.id)
      .maybeSingle();
    parsedOrder = oxygenCheckoutOrderSchema.safeParse(data);
    if (
      error ||
      !ownsOxygenCheckoutOrder(
        data,
        orderId,
        merchantId,
        customerId,
        user.id
      ) ||
      !parsedOrder.success
    )
      notFound();
  }
  const [
    { data: walletLedgerRows, error: walletLedgerError },
    { data: savingsLedgerRows, error: savingsLedgerError },
    prefill,
  ] = await Promise.all([
    client
      .from('customer_wallet_transactions')
      .select('amount, status, source_type, type')
      .eq('source_id', orderId)
      .eq('customer_id', customerId)
      .eq('merchant_id', merchantId),
    client
      .from('customer_savings_redemptions')
      .select('amount, metadata')
      .eq('order_id', orderId)
      .eq('customer_id', customerId)
      .eq('merchant_id', merchantId),
    readOxygenCustomerPrefill(
      client,
      orderId,
      user.id,
      isPayForMeClaimedOrder ? { customerId, merchantId } : undefined
    ),
  ]);
  if (walletLedgerError || savingsLedgerError) notFound();
  const walletLedgerSummary = summarizeWalletLedgerCredit(walletLedgerRows);
  const order = {
    ...parsedOrder.data,
    wallet_ledger_used: walletLedgerSummary.netCredit,
    wallet_reversal_completed: walletLedgerSummary.hasCompletedReversal,
    wallet_reversed_credit: walletLedgerSummary.reversedCredit,
    savings_ledger_used: sumActiveSavingsLedgerCredit(savingsLedgerRows),
  };
  const netPayable = getOxygenOrderNetPayable(order);
  const isPreGateway = isOxygenPreGatewayStatus(order.payment_status);
  const isZeroDuePreGateway = isPreGateway && netPayable <= 0;
  // For a Pay-for-Me order claimed by a third-party borrower, NEVER overwrite
  // borrower contact prefill with the requester's order email or display it in
  // Step 1 — prefill strictly from the borrower's own profile & session email.
  const borrowerEmail =
    user.email ??
    (prefill.email &&
    prefill.email.toLowerCase() !== order.customer_email?.toLowerCase()
      ? prefill.email
      : '');
  const names = order.customer_name?.trim().split(/\s+/) ?? [];
  const checkoutContact = isPayForMeClaimedOrder
    ? oxygenCustomerPrefillSchema.safeParse({
        ...prefill,
        email: borrowerEmail || undefined,
      })
    : oxygenCustomerPrefillSchema.safeParse({
        ...prefill,
        ...(names.length >= 2
          ? { first_name: names[0], last_name: names.slice(1).join(' ') }
          : {}),
        ...(order.customer_email ? { email: order.customer_email } : {}),
      });
  const contact = checkoutContact.success ? checkoutContact.data : prefill;
  const stepOneSummary = isPayForMeClaimedOrder
    ? `Paying for ${payForMeRequesterName || 'Friend'}${borrowerEmail ? ` · ${borrowerEmail}` : ''}`
    : `${order.customer_name ?? ''} · ${order.customer_email ?? ''}`;
  const applicationDialog = (
    <OxygenApplicationDialog
      orderId={orderId}
      merchantSlug={merchantSlug}
      selfieOrigins={selfieOrigins}
      hostedOrigins={hostedOrigins}
      prefill={contact}
      productAmount={netPayable}
      products={order.order_items.map((item) => ({
        ...item,
        imageUrl: oxygenOrderItemImage(item),
      }))}
      currency={order.currency}
    />
  );
  return (
    <CheckoutPage
      verifiedOxygenOrderId={order.id}
      oxygenStep={
        <>
          <CheckoutStepCard
            number={1}
            title="Contact Information"
            complete
            summary={stepOneSummary}
          />
          <CheckoutStepCard
            number={2}
            title="Delivery Method"
            complete
            summary="Delivery selection saved with this order"
          />
          <CheckoutStepCard number={3} title="Payment Method" active>
            {!isPreGateway ? (
              <p className="text-sm text-muted-foreground">
                This order has already been completed. No additional financing
                or payment is required.
              </p>
            ) : isZeroDuePreGateway ? (
              <p className="text-sm text-muted-foreground">
                This order is fully covered by store credit. No financing or
                additional payment is required.
              </p>
            ) : isPayForMeClaimedOrder && pfmData?.pay_for_me_token ? (
              <OxygenOrderConfirmationRedirect
                orderId={order.id}
                merchantId={merchantId}
                merchantSlug={merchantSlug}
                payForMeToken={pfmData.pay_for_me_token}
              >
                {applicationDialog}
              </OxygenOrderConfirmationRedirect>
            ) : (
              applicationDialog
            )}
          </CheckoutStepCard>
        </>
      }
      oxygenSummary={<OxygenSavedOrderSummary order={order} />}
      oxygenMobileSummary={<OxygenMobileOrderSummary order={order} />}
    />
  );
}
