import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import Expo from 'expo-server-sdk';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendPushNotificationChunks } from './expo-push-chunk-delivery';
import { createLazyExpoGetter } from './expo-push-lazy-client';

vi.mock('node:https', () => ({ request: vi.fn() }));

const url = 'https://exp.host/--/api/v2/push/send';
const token = 'synthetic-access-token';
const messages = [{ to: 'ExponentPushToken[valid]', body: 'synthetic push' }];
const invalidMessage = { to: 'not-an-expo-token', body: 'synthetic push' };
const send = (
  onDeliveryRejected = vi.fn(),
  expo = createLazyExpoGetter(() => token)(),
  onDeliveryStart = vi.fn()
) =>
  sendPushNotificationChunks(expo, messages, {
    requireDefinitiveTickets: true,
    onDeliveryRejected,
    onDeliveryStart,
  });

function reply(status: number, body: string, headers = {}) {
  const response = Object.assign(Readable.from([Buffer.from(body)]), {
    statusCode: status,
    complete: true,
    headers: { 'content-type': 'application/json', ...headers },
  });
  const end = vi.fn();
  vi.mocked(request).mockImplementationOnce((...args: unknown[]) => {
    const callback = args.at(-1) as (message: IncomingMessage) => void;
    end.mockImplementationOnce(() => callback(response as IncomingMessage));
    return Object.assign(new EventEmitter(), {
      end,
    }) as unknown as ReturnType<typeof request>;
  });
  return end;
}

beforeEach(() => {
  vi.mocked(request).mockReset();
  vi.mocked(request).mockImplementation(() => {
    throw new Error('Unexpected HTTPS request');
  });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockRejectedValue(new Error('Unexpected fetch'))
  );
  vi.spyOn(Expo.prototype, 'sendPushNotificationsAsync').mockRejectedValue(
    new Error('Unexpected SDK request')
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  {
    name: 'strict with all invalid tokens',
    strict: true,
    batch: [invalidMessage, invalidMessage],
    rejections: 1,
  },
  { name: 'strict but empty', strict: true, batch: [], rejections: 0 },
  {
    name: 'non-strict with invalid tokens',
    strict: false,
    batch: [invalidMessage],
    rejections: 0,
  },
])('handles local rejection when $name without dispatch', async ({
  strict,
  batch,
  rejections,
}) => {
  const expo = createLazyExpoGetter(() => token)();
  const chunk = vi.spyOn(expo, 'chunkPushNotifications');
  const onDeliveryRejected = vi.fn();
  const onDeliveryStart = vi.fn();
  const result = await sendPushNotificationChunks(expo, batch, {
    requireDefinitiveTickets: strict,
    onDeliveryRejected,
    onDeliveryStart,
  });

  expect(result).toEqual({
    deliveryUncertain: false,
    syntheticTicketIndexes: new Set(),
    tickets: batch.map(() => ({
      status: 'error',
      message: strict
        ? 'Invalid Expo push token'
        : `Invalid Expo push token: ${invalidMessage.to}`,
      details: { error: 'DeviceNotRegistered' },
    })),
  });
  expect(onDeliveryRejected).toHaveBeenCalledTimes(rejections);
  expect(onDeliveryStart).not.toHaveBeenCalled();
  expect(chunk).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(Expo.prototype.sendPushNotificationsAsync).not.toHaveBeenCalled();
});

it.each([
  {
    body: '{"data":[{"status":"ok","id":"accepted-ticket"}]}',
    uncertain: false,
  },
  { body: '{"data":[]}', uncertain: true },
])('does not treat mixed local and provider outcomes as rejection: %#', async ({
  body,
  uncertain,
}) => {
  const end = reply(200, body);
  const onDeliveryRejected = vi.fn();
  const onDeliveryStart = vi.fn();
  const result = await sendPushNotificationChunks(
    createLazyExpoGetter(() => token)(),
    [invalidMessage, ...messages],
    { requireDefinitiveTickets: true, onDeliveryRejected, onDeliveryStart }
  );

  expect(result.deliveryUncertain).toBe(uncertain);
  expect(result.syntheticTicketIndexes).toEqual(new Set(uncertain ? [1] : []));
  expect(onDeliveryStart).toHaveBeenCalledOnce();
  expect(onDeliveryRejected).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
  expect(end).toHaveBeenCalledExactlyOnceWith(JSON.stringify(messages));
  expect(Expo.prototype.sendPushNotificationsAsync).not.toHaveBeenCalled();
});

it('sends a single direct, bounded HTTPS POST using the injected credentials', async () => {
  const end = reply(200, '{"data":[{"status":"ok","id":"accepted-ticket"}]}');
  const onDeliveryStart = vi.fn(() => {
    expect(request).not.toHaveBeenCalled();
  });
  const result = await send(vi.fn(), undefined, onDeliveryStart);

  expect(result).toMatchObject({
    deliveryUncertain: false,
    tickets: [{ status: 'ok', id: 'accepted-ticket' }],
  });
  expect(onDeliveryStart).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    new URL(url),
    expect.objectContaining({
      agent: false,
      rejectUnauthorized: true,
      method: 'POST',
      signal: expect.any(AbortSignal),
      headers: expect.objectContaining({ authorization: `Bearer ${token}` }),
    }),
    expect.any(Function)
  );
  expect(end).toHaveBeenCalledExactlyOnceWith(JSON.stringify(messages));
  expect(Expo.prototype.sendPushNotificationsAsync).not.toHaveBeenCalled();
});

it.each([
  301, 307, 421, 429, 503,
])('never redirects or retries a strict chunk after HTTP %i', async (status) => {
  reply(status, '{"data":[{"status":"ok","id":"accepted-ticket"}]}', {
    location: 'https://example.invalid/elsewhere',
    'retry-after': '0',
  });
  const rejected = vi.fn();
  const result = await send(rejected);
  expect(result.deliveryUncertain).toBe(true);
  expect(request).toHaveBeenCalledOnce();
  expect(rejected).not.toHaveBeenCalled();
  expect(Expo.prototype.sendPushNotificationsAsync).not.toHaveBeenCalled();
});

it('fails closed for an SDK instance without a registered direct sender', async () => {
  const onDeliveryRejected = vi.fn();
  expect((await send(onDeliveryRejected, new Expo())).deliveryUncertain).toBe(
    true
  );
  expect(onDeliveryRejected).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(Expo.prototype.sendPushNotificationsAsync).not.toHaveBeenCalled();
});

it.each([
  {
    body: '{"data":[{"status":"error","details":{"error":"MessageRateExceeded"}}]}',
    rejected: true,
    unknown: false,
  },
  {
    body: '{"data":[{"status":"ok","id":"real-ticket"}]}',
    rejected: false,
    unknown: false,
  },
  {
    body: '{"data":[{"status":"ok","id":"one"},{"status":"ok","id":"two"}]}',
    rejected: false,
    unknown: true,
  },
  { body: '{"data":[]}', rejected: false, unknown: true },
  {
    body: '{"data":[{"status":"ok","status":"error","details":{"error":"MessageRateExceeded"}}]}',
    rejected: false,
    unknown: true,
  },
  {
    body: '{"data":[{"status":"error","details":{"error":"MessageRateExceeded"}}],"errors":[{"code":"other"}]}',
    rejected: false,
    unknown: true,
  },
  {
    body: `{"data":[{"status":"ok","id":"${token}"}]}`,
    rejected: false,
    unknown: true,
  },
  {
    body: `{"data":[{"status":"error","details":{"error":"MessageRateExceeded"}}]}${' '.repeat(262_144)}`,
    rejected: false,
    unknown: true,
  },
])('requires a bounded, unambiguous ticket vector: %#', async ({
  body,
  rejected,
  unknown,
}) => {
  reply(200, body);
  const onDeliveryRejected = vi.fn();
  const result = await send(onDeliveryRejected);
  expect(result.deliveryUncertain).toBe(unknown);
  expect(onDeliveryRejected).toHaveBeenCalledTimes(rejected ? 1 : 0);
  expect(JSON.stringify(result)).not.toContain(token);
});

it('does not propagate a provider error message or echoed credentials', async () => {
  reply(
    200,
    `{"data":[{"status":"error","message":"${token}","details":{"error":"MessageRateExceeded","expoPushToken":"${messages[0].to}"}}]}`
  );
  const result = await send();
  expect(result.tickets).toEqual([
    {
      status: 'error',
      message: 'Expo rejected the push notification',
      details: { error: 'MessageRateExceeded' },
    },
  ]);
});

it('times out a stalled request without a second attempt', async () => {
  vi.useFakeTimers();
  const end = vi.fn();
  vi.mocked(request).mockReturnValueOnce(
    Object.assign(new EventEmitter(), {
      end,
    }) as unknown as ReturnType<typeof request>
  );
  const rejected = vi.fn();
  const pending = send(rejected);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await pending).toMatchObject({ deliveryUncertain: true });
  expect(request).toHaveBeenCalledOnce();
  expect(end).toHaveBeenCalledOnce();
  expect(rejected).not.toHaveBeenCalled();
});
