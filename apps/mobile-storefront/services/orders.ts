import Constants from 'expo-constants';
import { DEFAULT_TIMEOUT, fetchWithRetry } from '@/lib/api';
import { checkNetworkConnectivity } from '@/lib/api-core';
import { resolveApiBaseUrl } from '@/lib/api-url';
import { assertQueuedCreateOrderSendOwner } from '@/lib/assert-queued-create-order-send-owner';
import { getCheckoutAttemptKey } from '@/lib/checkout-attempt-key';
import { createLogger } from '@/lib/logger';
import { resolveCheckoutAuthPartition } from '@/lib/resolve-checkout-auth-partition';
import {
  supabase,
  supabaseAuthStorage,
  supabaseAuthStorageKey,
} from '@/lib/supabase';
import { useCartStore } from '@/stores/cart-store';
import {
  mapCreateOrderException,
  OrderError,
  throwOrderHttpError,
} from './orders.errors';
import { type CreateOrderResult, parseOrderResponse } from './orders.response';
import {
  type CreateOrderRequest,
  CreateOrderRequestSchema,
} from './orders.schemas';
import { recordOrderCreatedAnalytics } from './orders-analytics';
import { resolveCheckoutAnalyticsDistinctId } from './orders-analytics-distinct-id';
import {
  cartBindingMatchesCurrentDevice,
  readSharedCartOrderProof,
} from './orders-cart-binding';
import { buildSnapshottedOrderPayload } from './orders-credit-freeze';
import { releaseCreditAfterDefinitiveRejection } from './orders-credit-release';
import {
  resolveCheckoutOrderAuth,
  verifyLiveCheckoutSendOwner,
} from './orders-live-auth-owner';
import {
  getCustomerOrders as getCustomerOrdersForMerchant,
  getOrder as getOrderForCustomer,
} from './orders-queries';
import { getCheckoutStoredSession } from './orders-session';
import { validateCheckoutUser } from './orders-user-validation';
import { readCheckoutStoredSession } from './read-checkout-stored-session';
import { resolveEffectiveCheckoutGeneration } from './resolve-effective-checkout-generation';

export { OrderError } from './orders.errors';
export type {
  CreateOrderRequest,
  OrderItem,
  OrderResponse,
} from './orders.schemas';

const log = createLogger('Order');

const API_URL = resolveApiBaseUrl(
  process.env.EXPO_PUBLIC_API_URL || Constants.expoConfig?.extra?.apiUrl
);

const MERCHANT_ID =
  Constants.expoConfig?.extra?.merchantId ||
  '6b5cb8a4-5575-456c-b936-8cdfae30db74';

export type CreateOrderOptions = {
  checkoutGeneration?: string;
  analyticsPaymentMethod?: string;
  expectedOwner?: string;
  expectedMerchantId?: string;
  queuedReplay?: boolean;
};

export async function createOrder(
  request: CreateOrderRequest,
  options?: CreateOrderOptions
): Promise<CreateOrderResult> {
  if (
    options?.expectedMerchantId !== undefined &&
    options.expectedMerchantId !== MERCHANT_ID
  )
    throw new OrderError(
      'This order does not match the verified staging merchant',
      'VALIDATION_ERROR'
    );
  const startTime = Date.now();
  const frozenCheckoutGeneration = options?.checkoutGeneration;
  const checkoutGeneration =
    frozenCheckoutGeneration || useCartStore.getState().checkoutGeneration;

  const validationResult = CreateOrderRequestSchema.safeParse(request);
  if (!validationResult.success) {
    const errorMessage = validationResult.error.issues
      .map((e: { message: string }) => e.message)
      .join(', ');
    throw new OrderError(
      errorMessage,
      'VALIDATION_ERROR',
      validationResult.error
    );
  }
  const validatedRequest = validationResult.data;
  if (
    !cartBindingMatchesCurrentDevice(
      validatedRequest.shared_cart,
      useCartStore.getState().sharedCartRef,
      MERCHANT_ID
    )
  ) {
    throw new OrderError(
      'Review your shared cart before checkout.',
      'CART_REVIEW_REQUIRED'
    );
  }

  const isOnline = await checkNetworkConnectivity();
  if (!isOnline) {
    throw new OrderError(
      'No internet connection. Please check your network and try again.',
      'NETWORK_ERROR'
    );
  }

  // 3. Auth is optional because the storefront supports guest checkout.
  // When a valid session exists, forward it so the server can link the order.
  const initialSession = await readCheckoutStoredSession(
    supabaseAuthStorage,
    supabaseAuthStorageKey
  );
  // A persisted token can still be accepted by Auth while the Data API no
  // longer has a compatible signing key for it. Refresh before the money/order
  // boundary so PostgREST receives a token minted by the active signing key.
  const {
    outcome: authOutcome,
    storedSession,
    usedActiveSessionRecovery,
  } = await resolveCheckoutOrderAuth({
    auth: supabase.auth,
    expectedOwner: options?.expectedOwner,
    initialStoredSession: initialSession.session,
    readCurrentStoredSession: () =>
      getCheckoutStoredSession(supabaseAuthStorage, supabaseAuthStorageKey),
  });
  const { session } = authOutcome.result;
  const {
    data: { user },
    error: authError,
  } =
    authOutcome.result.canValidateUser && session?.access_token
      ? await validateCheckoutUser(supabase.auth, session.access_token)
      : { data: { user: null }, error: null };

  // Falls back to the cart generation when resolution itself fails before
  // assigning the effective value below.
  let effectiveCheckoutGeneration = checkoutGeneration;
  try {
    const resolvedGeneration = await resolveEffectiveCheckoutGeneration({
      checkoutGeneration,
      frozenCheckoutGeneration,
      queuedReplay: options?.queuedReplay,
    });
    effectiveCheckoutGeneration =
      resolvedGeneration.effectiveCheckoutGeneration;
    const attemptKeyOptions = resolvedGeneration.attemptKeyOptions;
    // The snapshotted payload can reject on storage failures, so it is built
    // inside the try block: every failure maps to an OrderError below.
    const posthogDistinctId = resolveCheckoutAnalyticsDistinctId(
      !authError ? user?.id : null
    );
    const orderPayload = await buildSnapshottedOrderPayload(
      {
        merchantId: MERCHANT_ID,
        request: validatedRequest,
        ...(posthogDistinctId && { posthogDistinctId }),
        ...(!authError && user?.id && { userId: user.id }),
      },
      effectiveCheckoutGeneration
    );
    // Local retry partition only: a getUser timeout must not rotate the key.
    // The submitted payload and server authorization remain unchanged.
    // The auth partition map and the idempotency key are derived under
    // the resolved generation: using the possibly-stale cart value here
    // would fork both away from the frozen payload on retries started
    // before rehydration completed.
    const authPartition = await resolveCheckoutAuthPartition(
      effectiveCheckoutGeneration,
      storedSession?.user?.id,
      { sessionReadInconclusive: initialSession.timedOut && !storedSession }
    );
    const idempotencyKey =
      validatedRequest.idempotency_key ??
      (await getCheckoutAttemptKey(
        {
          ...orderPayload,
          user_id: authPartition,
        },
        validatedRequest.payment_method === 'uba_redvault'
          ? `${effectiveCheckoutGeneration}:uba_redvault`
          : effectiveCheckoutGeneration,
        attemptKeyOptions
      ));
    const sendSession = await readCheckoutStoredSession(
      supabaseAuthStorage,
      supabaseAuthStorageKey
    );
    if (options?.queuedReplay === true) {
      assertQueuedCreateOrderSendOwner(options?.expectedOwner, {
        resolvedUserIds: [user?.id, session?.user?.id],
        storageReadInconclusive: sendSession.timedOut,
        storageUserId: sendSession.session?.user?.id,
      });
    } else {
      await verifyLiveCheckoutSendOwner(options?.expectedOwner, {
        auth: supabase.auth,
        authFailureReason: authOutcome.failureReason,
        resolvedUserIds: [user?.id, session?.user?.id],
        sendSession,
        usedActiveSessionRecovery,
      });
    }

    log.info('Submitting order request', {
      apiUrl: API_URL,
      itemCount: orderPayload.items.length,
      paymentMethod: orderPayload.payment_method,
      paymentStatus: orderPayload.payment_status,
      selectedQuoteId: orderPayload.selected_quote_id,
      shippingFee: orderPayload.shipping_fee,
      shippingProvider: orderPayload.shipping_provider,
      subtotal: orderPayload.subtotal,
      taxAmount: orderPayload.tax_amount,
    });

    const cartProof = await readSharedCartOrderProof(
      validatedRequest.shared_cart,
      MERCHANT_ID,
      user?.id ?? session?.user?.id
    );
    const response = await fetchWithRetry(
      `${API_URL}/api/orders`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
          ...(cartProof ? { 'x-cart-proof': cartProof } : {}),
          ...authOutcome.result.authorizationHeaders,
        },
        body: JSON.stringify(orderPayload),
      },
      {
        // UI retries reuse the persisted checkout identity. Keep transport retries
        // bounded here; a lost response must never rotate the order key.
        maxRetries: 0,
        timeout: DEFAULT_TIMEOUT,
      }
    );

    if (!response.ok) {
      await throwOrderHttpError(response, startTime);
    }

    const normalizedOrderResponse = await parseOrderResponse(response, log);
    const replayed =
      response.headers.get('x-idempotency-replayed') === 'true' ||
      normalizedOrderResponse.idempotency?.replayed === true;

    recordOrderCreatedAnalytics(
      normalizedOrderResponse,
      request,
      startTime,
      options?.analyticsPaymentMethod
    );

    // The submitted generation travels with the response so rollback
    // recovery replays this exact order identity on retry.
    return replayed
      ? {
          ...normalizedOrderResponse,
          effectiveCheckoutGeneration,
          idempotency: { replayed: true },
        }
      : { ...normalizedOrderResponse, effectiveCheckoutGeneration };
  } catch (error) {
    const mapped = mapCreateOrderException(error, startTime);
    // The payload was frozen under the resolved generation, so rejection
    // cleanup releases that same snapshot; releasing the possibly-stale
    // cart generation would leave the rejected fields behind for retries.
    await releaseCreditAfterDefinitiveRejection(
      mapped.code,
      effectiveCheckoutGeneration
    );
    throw mapped;
  }
}

export function getOrder(orderId: string, customerId: string) {
  return getOrderForCustomer(orderId, customerId);
}

export function getCustomerOrders(customerId: string) {
  return getCustomerOrdersForMerchant(customerId, MERCHANT_ID);
}
