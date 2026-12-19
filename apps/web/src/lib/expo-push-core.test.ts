import { describe, expect, it, vi } from 'vitest';
import {
  notifyCustomerWithStore,
  notifyMerchantWithStore,
} from './expo-push-core';
import { createLazyExpoGetter } from './expo-push-lazy-client';
import { activateProtectionMessage } from './expo-push-messages';
import { sendExpoPushOnce } from './expo-push-single-attempt';
import type { PushDelivery } from './expo-push-types';

vi.mock('./expo-push-single-attempt', () => ({ sendExpoPushOnce: vi.fn() }));

function delivery(overrides: Partial<PushDelivery> = {}): PushDelivery {
  return {
    deactivateTokens: vi.fn(async () => ({ error: null })),
    fetchCustomerTokens: vi.fn(async () => ({ data: [], error: null })),
    fetchMerchantTokens: vi.fn(async () => ({ data: [], error: null })),
    getExpo: vi.fn(),
    insertAttempt: vi.fn(async () => ({ error: null })),
    insertTickets: vi.fn(async () => ({ error: null })),
    ...overrides,
  } as PushDelivery;
}

describe('createLazyExpoGetter', () => {
  it('warns once when no access token is configured and caches the client', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const getExpo = createLazyExpoGetter(() => undefined);

    expect(getExpo()).toBe(getExpo());
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('activateProtectionMessage', () => {
  it('names the order and carries the insurance activation payload', () => {
    expect(activateProtectionMessage('o1', 'A-1')).toMatchObject({
      body: expect.stringContaining('#A-1'),
      data: { orderId: 'o1', orderNumber: 'A-1', type: 'insurance_activation' },
    });
  });
});

describe('notifyCustomerWithStore delivery outcome', () => {
  it.each([
    ['insertTickets', { sent: 0, deliveryOutcome: 'unknown' }],
    ['insertAttempt', { sent: 1 }],
  ] as const)('preserves delivery information if %s throws after dispatch', async (phase, outcome) => {
    const expo = {
      chunkPushNotifications: (messages: unknown[]) => [messages],
      sendPushNotificationsAsync: vi.fn(async () => [
        { status: 'ok', id: 'ticket-1' },
      ]),
    };
    const store = delivery({
      fetchCustomerTokens: vi.fn(async () => ({
        data: [
          { token: 'ExponentPushToken[abcdefghijklmnop]', platform: 'ios' },
        ],
        error: null,
      })),
      getExpo: () => expo as unknown as ReturnType<PushDelivery['getExpo']>,
      [phase]: vi.fn().mockRejectedValueOnce(new Error('Storage unavailable')),
    });

    const result = await notifyCustomerWithStore(
      store,
      'customer-1',
      'Offer',
      'New price'
    );

    expect(expo.sendPushNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject(outcome);
  });
});

describe('notifyMerchantWithStore', () => {
  it('delivers to nobody for an empty recipient list without touching the store', async () => {
    const store = delivery();

    const result = await notifyMerchantWithStore(
      store,
      'm',
      't',
      'b',
      undefined,
      'orders',
      {
        recipientUserIds: [],
      }
    );

    expect(result).toEqual({ errors: [], failed: 0, sent: 0 });
    expect(store.fetchMerchantTokens).not.toHaveBeenCalled();
  });

  it('records a skipped attempt through the store when there are no tokens', async () => {
    const store = delivery();

    await notifyMerchantWithStore(
      store,
      'm',
      't',
      'b',
      { type: 'x' },
      'orders',
      {
        recipientUserIds: ['u'],
      }
    );

    expect(store.insertAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ merchant_id: 'm', status: 'skipped_no_tokens' })
    );
  });

  it('reports a token lookup failure as a failed attempt', async () => {
    const store = delivery({
      fetchMerchantTokens: vi.fn(async () => ({
        data: null,
        error: { message: 'down' },
      })),
    });

    const result = await notifyMerchantWithStore(store, 'm', 't', 'b');

    expect(result.errors).toEqual(['down']);
    expect(store.insertAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'skipped_no_tokens' })
    );
  });
});

describe('notifyMerchantWithStore message shape', () => {
  const TOKEN = 'ExponentPushToken[abcdefghijklmnop]';

  function deliveryWithExpo() {
    const sentMessages: Record<string, unknown>[] = [];
    const expo = {
      chunkPushNotifications: (messages: Record<string, unknown>[]) => [
        messages,
      ],
      sendPushNotificationsAsync: vi.fn(
        async (chunk: Record<string, unknown>[]) => {
          sentMessages.push(...chunk);
          return chunk.map(() => ({ status: 'ok', id: 'ticket-1' }));
        }
      ),
    };
    const store = delivery({
      fetchMerchantTokens: vi.fn(async () => ({
        data: [{ token: TOKEN, user_id: 'u' }],
        error: null,
      })),
      getExpo: vi.fn(() => expo),
    } as unknown as Partial<PushDelivery>);
    return { sentMessages, store };
  }

  it('carries the category on the push so the app can show its action buttons', async () => {
    const { sentMessages, store } = deliveryWithExpo();

    await notifyMerchantWithStore(store, 'm', 't', 'b', undefined, 'general', {
      categoryId: 'chat_reply',
    });

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toMatchObject({
      categoryId: 'chat_reply',
      channelId: 'general',
    });
  });

  it('adds no category when none is asked for', async () => {
    const { sentMessages, store } = deliveryWithExpo();

    await notifyMerchantWithStore(store, 'm', 't', 'b', undefined, 'general');

    expect(sentMessages[0]).not.toHaveProperty('categoryId');
    expect(sentMessages[0]).toMatchObject({ priority: 'default' });
  });
});
describe('Jumia merchant delivery evidence', () => {
  const data = { type: 'new_order', source: 'jumia' };
  it('does not settle a missing token lookup as zero recipients', async () => {
    const store = delivery({
      fetchMerchantTokens: vi
        .fn()
        .mockResolvedValue({ data: null, error: null }),
    });
    const result = await notifyMerchantWithStore(
      store,
      'm',
      't',
      'b',
      data,
      'orders'
    );
    expect(result.errors.length).toBeGreaterThan(0);
    expect(store.getExpo).not.toHaveBeenCalled();
  });
  it.each([
    {
      status: 'error',
      id: 'accepted-ticket',
      details: { error: 'MessageRateExceeded' },
    },
    { status: 'error', details: { error: 'UnknownError' } },
    { status: 'ok', id: '' },
    { status: 'ok', id: 'accepted', details: { error: 'InvalidCredentials' } },
    { status: 'ok' },
  ])('holds contradictory or unverifiable Expo ticket %j', async (ticket) => {
    const expo = createLazyExpoGetter(() => 'synthetic-access-token')();
    vi.spyOn(expo, 'sendPushNotificationsAsync').mockRejectedValue(
      new Error('Unexpected SDK request')
    );
    vi.mocked(sendExpoPushOnce).mockReset().mockResolvedValueOnce([ticket]);
    const store = delivery({
      fetchMerchantTokens: vi.fn().mockResolvedValue({
        data: [{ token: 'ExponentPushToken[abcdefghijklmnop]' }],
        error: null,
      }),
      getExpo: vi.fn().mockReturnValue(expo),
    });
    const onDeliveryRejected = vi.fn();
    const result = await notifyMerchantWithStore(
      store,
      'm',
      't',
      'b',
      data,
      'orders',
      { onDeliveryRejected }
    );
    expect(result.deliveryOutcome).toBe('unknown');
    expect(sendExpoPushOnce).toHaveBeenCalledOnce();
    expect(onDeliveryRejected).not.toHaveBeenCalled();
    expect(store.insertTickets).not.toHaveBeenCalled();
  });
});
it.each([
  { data: null, error: null },
  { data: null, error: { message: 'offline' } },
])('reports failed Jumia token lookup as pre-dispatch: %j', async (lookup) => {
  const store = delivery({
    fetchMerchantTokens: vi.fn().mockResolvedValue(lookup),
    getExpo: vi.fn(),
  });
  const result = await notifyMerchantWithStore(store, 'm', 't', 'b', {
    type: 'new_order',
    source: 'jumia',
  });
  expect(result).toMatchObject({
    sent: 0,
    failed: 0,
    deliveryNotStarted: true,
    errors: [expect.any(String)],
  });
  expect(store.getExpo).not.toHaveBeenCalled();
});
it('reports a thrown Jumia token lookup as pre-dispatch', async () => {
  const store = delivery({
    fetchMerchantTokens: vi.fn().mockRejectedValue(new Error('offline')),
    getExpo: vi.fn(),
  });
  const result = await notifyMerchantWithStore(store, 'm', 't', 'b', {
    type: 'new_order',
    source: 'jumia',
  });
  expect(result).toMatchObject({ deliveryNotStarted: true });
  expect(store.getExpo).not.toHaveBeenCalled();
});
it('preserves Jumia pre-dispatch evidence if the attempt audit rejects', async () => {
  const store = delivery({
    fetchMerchantTokens: vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'lookup offline' },
    }),
    insertAttempt: vi.fn().mockRejectedValue(new Error('audit offline')),
    getExpo: vi.fn(),
  });
  await expect(
    notifyMerchantWithStore(store, 'm', 't', 'b', {
      type: 'new_order',
      source: 'jumia',
    })
  ).resolves.toMatchObject({ deliveryNotStarted: true });
  expect(store.insertAttempt).toHaveBeenCalledOnce();
  expect(store.getExpo).not.toHaveBeenCalled();
});
