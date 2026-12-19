import type Expo from 'expo-server-sdk';
import type { ExpoPushMessage } from 'expo-server-sdk';
import { preparePushNotificationPayload } from '@/lib/prepare-push-notification-payload';
import {
  readNotificationType,
  recordPushAttemptWithStore,
} from './expo-push-attempts';
import {
  type DeliveryStartOptions,
  type PushChunkDelivery,
  sendPushNotificationChunks,
} from './expo-push-chunk-delivery';
import { excludeDeliveredTokens } from './expo-push-retry';
import { processTicketsWithStore } from './expo-push-tickets';
import type {
  MerchantNotificationOptions,
  NotificationChannel,
  NotificationSendResult,
  PushDelivery,
} from './expo-push-types';
import {
  createDeliveryStartBoundary,
  unknownDeliveryOutcome,
} from './push-delivery-boundary';

/**
 * Use only injected stores so restricted workers need no service-role import.
 * Validate and chunk messages, returning one ticket per input (synthetic
 * for invalid tokens). Provider throws set deliveryUncertain; ticket error
 * codes alone cannot prove whether a send happened.
 */
export function sendPushNotificationsWith(
  expo: Expo,
  messages: ExpoPushMessage[],
  options?: DeliveryStartOptions
): Promise<PushChunkDelivery> {
  return sendPushNotificationChunks(expo, messages, {
    onDeliveryStart: options?.onDeliveryStart,
    onDeliveryRejected: options?.onDeliveryRejected,
    requireDefinitiveTickets: options?.requireDefinitiveTickets,
  });
}

/** Send to active merchant admin tokens. */
export async function notifyMerchantWithStore(
  store: PushDelivery,
  merchantId: string,
  title: string,
  body: string,
  data?: Record<string, unknown>,
  channelId: NotificationChannel = 'general',
  options?: MerchantNotificationOptions
): Promise<NotificationSendResult> {
  if (options?.recipientUserIds?.length === 0) {
    return { sent: 0, failed: 0, errors: [] };
  }

  const jumiaOrder = data?.source === 'jumia' && data.type === 'new_order';
  const lookupIncomplete = () => ({
    sent: 0,
    failed: 0,
    errors: ['Incomplete merchant token lookup'],
    deliveryNotStarted: true as const,
  });
  const lookup = async () =>
    store.fetchMerchantTokens({
      merchantId,
      recipientUserIds: options?.recipientUserIds,
      requiredCapability: options?.requiredShipmentUpdateCapability,
    });
  const response = jumiaOrder
    ? await lookup().catch(() => null)
    : await lookup();
  if (response === null) return lookupIncomplete();
  const { data: fetchedTokens, error } = response;
  if (jumiaOrder && !error && !Array.isArray(fetchedTokens))
    return lookupIncomplete();
  if (error) {
    console.error('Error fetching push tokens:', error);
    const result = { sent: 0, failed: 0, errors: [error.message] };
    await recordPushAttemptWithStore(store, {
      merchantId,
      appType: 'admin',
      channel: channelId,
      notificationType: readNotificationType(data),
      title,
      body,
      payload: data,
      tokenCount: 0,
      result,
    }).catch((auditError: unknown) => {
      if (!jumiaOrder) throw auditError;
      console.error('Failed to record Jumia push token lookup failure');
    });
    return jumiaOrder ? { ...result, deliveryNotStarted: true } : result;
  }

  // Avoid retrying tokens reached by an earlier partial attempt.
  const tokens = excludeDeliveredTokens(
    fetchedTokens ?? [],
    options?.excludeTokens
  );

  if (tokens.length === 0) {
    const result = { sent: 0, failed: 0, errors: [] };
    await recordPushAttemptWithStore(store, {
      merchantId,
      appType: 'admin',
      channel: channelId,
      notificationType: readNotificationType(data),
      title,
      body,
      payload: data,
      tokenCount: 0,
      result,
    });
    return result;
  }

  const messages: ExpoPushMessage[] = tokens.map((t) => ({
    to: t.token,
    title,
    body,
    data,
    sound: 'default' as const,
    channelId,
    ...(options?.categoryId ? { categoryId: options.categoryId } : {}),
    priority: (channelId === 'orders' ? 'high' : 'default') as
      | 'high'
      | 'default',
  }));

  let result: NotificationSendResult;
  const deliveryBoundary = createDeliveryStartBoundary(
    options?.onDeliveryStart
  );
  try {
    const { deliveryUncertain, tickets } = await sendPushNotificationsWith(
      store.getExpo(),
      messages,
      {
        ...options,
        requireDefinitiveTickets:
          jumiaOrder || options?.requireDefinitiveTickets,
        onDeliveryStart: deliveryBoundary.markDeliveryStarted,
      }
    );

    result = await processTicketsWithStore(tickets, tokens, store, {
      merchantId,
      appType: 'admin',
      channel: channelId,
      notificationType: readNotificationType(data),
      deliveryUncertain,
    });
  } catch (error) {
    result = {
      sent: 0,
      failed: tokens.length,
      ...unknownDeliveryOutcome(deliveryBoundary.wasDeliveryStarted()),
      errors: [
        error instanceof Error ? error.message : 'Unknown push send error',
      ],
    };
  }

  await recordPushAttemptWithStore(store, {
    merchantId,
    appType: 'admin',
    channel: channelId,
    notificationType: readNotificationType(data),
    title,
    body,
    payload: data,
    tokenCount: tokens.length,
    result,
  });
  return result;
}

/**
 * Send notification to all active **storefront** tokens for a customer.
 */
export async function notifyCustomerWithStore(
  store: PushDelivery,
  userId: string,
  title: string,
  body: string,
  data?: Record<string, unknown>,
  channelId: NotificationChannel = 'orders',
  options?: { merchantId?: string } & DeliveryStartOptions
): Promise<NotificationSendResult> {
  const payload = preparePushNotificationPayload(data);

  // Merchant-specific notifications (e.g. wallet credits) must scope to the
  // tokens registered for that merchant's storefront — a user with tokens
  // from several merchant builds would otherwise get merchant A's push on
  // merchant B's app.
  const { data: tokens, error } = await store.fetchCustomerTokens({
    userId,
    merchantId: options?.merchantId,
    requiredCapability: options?.requiredShipmentUpdateCapability,
  });

  if (error) {
    console.error('Error fetching customer push tokens:', error);
    const result = { sent: 0, failed: 0, errors: [error.message] };
    await recordPushAttemptWithStore(store, {
      merchantId: options?.merchantId,
      userId,
      appType: 'storefront',
      channel: channelId,
      notificationType: readNotificationType(payload),
      title,
      body,
      payload,
      tokenCount: 0,
      result,
    });
    return result;
  }

  if (!tokens || tokens.length === 0) {
    const result = { sent: 0, failed: 0, errors: [] };
    await recordPushAttemptWithStore(store, {
      merchantId: options?.merchantId,
      userId,
      appType: 'storefront',
      channel: channelId,
      notificationType: readNotificationType(payload),
      title,
      body,
      payload,
      tokenCount: 0,
      result,
    });
    return result;
  }

  const messages: ExpoPushMessage[] = tokens.map((t) => ({
    to: t.token,
    title,
    body,
    data: payload,
    sound: 'default' as const,
    channelId,
    priority: (channelId === 'orders' ? 'high' : 'default') as
      | 'high'
      | 'default',
  }));

  let result: NotificationSendResult;
  const deliveryBoundary = createDeliveryStartBoundary(
    options?.onDeliveryStart
  );
  try {
    const { deliveryUncertain, tickets } = await sendPushNotificationsWith(
      store.getExpo(),
      messages,
      {
        onDeliveryStart: deliveryBoundary.markDeliveryStarted,
        onDeliveryRejected: options?.onDeliveryRejected,
      }
    );

    result = await processTicketsWithStore(tickets, tokens, store, {
      merchantId: options?.merchantId,
      userId,
      appType: 'storefront',
      channel: channelId,
      notificationType: readNotificationType(payload),
      deliveryUncertain,
    });
  } catch (error) {
    result = {
      sent: 0,
      failed: tokens.length,
      ...unknownDeliveryOutcome(deliveryBoundary.wasDeliveryStarted()),
      errors: [
        error instanceof Error ? error.message : 'Unknown push send error',
      ],
    };
  }

  await recordPushAttemptWithStore(store, {
    merchantId: options?.merchantId,
    userId,
    appType: 'storefront',
    channel: channelId,
    notificationType: readNotificationType(payload),
    title,
    body,
    payload,
    tokenCount: tokens.length,
    result,
  }).catch((error: unknown) => {
    console.error('Failed to record storefront push attempt:', error);
  });
  return result;
}
