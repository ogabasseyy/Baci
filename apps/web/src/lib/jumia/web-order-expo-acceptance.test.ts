import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { prepareJumiaWebOrderExpoAcceptance } from './web-order-expo-acceptance';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: send,
}));

const URL = 'https://exp.host/--/api/v2/push/send';
const held = { kind: 'held' };
const merchantId = '11111111-1111-4111-8111-111111111111';
const tokenOne = 'ExpoPushToken[synthetic-registration-1]';
const tokenTwo = 'ExponentPushToken[synthetic-registration-2]';
const idOne = '55555555-5555-4555-8555-555555555555';
const idTwo = '66666666-6666-4666-8666-666666666666';
const one = { status: 'ok', id: 'opaque_ticket-1' };
const two = { status: 'ok', id: 'opaque_ticket-2' };
const bodyOne =
  '{"to":"ExpoPushToken[synthetic-registration-1]","title":"Jumia order","body":"Synthetic order","data":{"type":"jumia_order","jumia_order_number":"JD-123","amount":800,"currency":"NGN"},"sound":"default","channelId":"orders","priority":"high"}';
const bodyTwo =
  '{"to":"ExponentPushToken[synthetic-registration-2]","title":"Jumia order","body":"Synthetic order","data":{"type":"jumia_order","jumia_order_number":"JD-123","amount":800,"currency":"NGN"},"sound":"default","channelId":"orders","priority":"high"}';

function recipient(registrationId: string, token: string) {
  return { merchantId, registrationId, token, appType: 'admin', active: true };
}

function work() {
  return {
    claim: {
      environment: 'staging' as const,
      merchantId,
      shopId: 'shop-ng',
      marketplaceKey: 'retail',
      leaseId: '22222222-2222-4222-8222-222222222222',
      jumiaOrderId: 'remote-order',
      canonicalId: '33333333-3333-4333-8333-333333333333',
      attemptId: '44444444-4444-4444-8444-444444444444',
      expiresAt: Date.now() + 60_000,
    },
    recipients: [recipient(idOne, tokenOne), recipient(idTwo, tokenTwo)],
    message: {
      title: 'Jumia order',
      body: 'Synthetic order',
      orderNumber: 'JD-123',
      amount: 800,
      currency: 'NGN',
    },
  };
}

function wire(body: BodyInit, init?: ResponseInit, url = URL) {
  const headers = new Headers(init?.headers);
  if (!headers.has('content-type'))
    headers.set('content-type', 'application/json; charset=utf-8');
  const response = new Response(body, { ...init, headers });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

beforeEach(() => send.mockReset());

it('posts one exact immutable projection and correlates all accepted tickets in request order', async () => {
  const input = work();
  const original = { ...input.claim };
  const prepared = prepareJumiaWebOrderExpoAcceptance(
    input,
    new AbortController().signal
  );
  input.claim.attemptId = '99999999-9999-4999-8999-999999999999';
  input.recipients.reverse();
  input.message.title = 'Different';
  send.mockResolvedValueOnce(wire(JSON.stringify({ data: [two, one] })));
  const signal = new AbortController().signal;
  const payload = `[${bodyOne},${bodyTwo}]`;
  const results = await Promise.all([
    prepared?.sendOnce(signal),
    prepared?.sendOnce(signal),
  ]);
  expect(results).toEqual([
    {
      kind: 'expo-accepted',
      claim: original,
      payloadSha256: createHash('sha256').update(payload).digest('hex'),
      tickets: [
        { registrationId: idOne, ticketId: 'opaque_ticket-2' },
        { registrationId: idTwo, ticketId: 'opaque_ticket-1' },
      ],
    },
    held,
  ]);
  expect(send).toHaveBeenCalledExactlyOnceWith(URL, {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: expect.any(AbortSignal),
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: payload,
  });
});

it.each([
  one,
  [one],
])('accepts the documented one-recipient format %#', async (data) => {
  const input = work();
  input.recipients.pop();
  const signal = new AbortController().signal;
  send.mockResolvedValueOnce(wire(JSON.stringify({ data })));
  const prepared = prepareJumiaWebOrderExpoAcceptance(input, signal);
  await expect(prepared?.sendOnce(signal)).resolves.toMatchObject({
    kind: 'expo-accepted',
    tickets: [{ registrationId: idOne, ticketId: 'opaque_ticket-1' }],
  });
  expect(send).toHaveBeenCalledExactlyOnceWith(
    URL,
    expect.objectContaining({ body: bodyOne })
  );
});

const goodBody = JSON.stringify({ data: [one, two] });
it.each<{
  name: string;
  status?: number;
  headers?: Record<string, string>;
  url?: string;
  body?: string;
}>([
  { name: 'HTTP 201', status: 201 },
  { name: 'HTTP 421', status: 421 },
  { name: 'redirect', status: 307, headers: { location: '/again' } },
  { name: 'foreign response URL', url: 'https://different.invalid' },
  { name: 'range', headers: { 'content-range': 'bytes 0-5/300' } },
  { name: 'truncated declared body', headers: { 'content-length': '500' } },
  { name: 'unsupported encoding', headers: { 'content-encoding': 'gzip' } },
  { name: 'not JSON', headers: { 'content-type': 'text/plain' } },
  { name: 'oversized', body: goodBody.padStart(1_048_577, ' ') },
  { name: 'truncated JSON', body: goodBody.slice(0, -1) },
  { name: 'incomplete ticket set', body: JSON.stringify({ data: [one] }) },
  {
    name: 'extra ticket',
    body: JSON.stringify({ data: [one, two, { ...one, id: 'third' }] }),
  },
  {
    name: 'one object for two registrations',
    body: JSON.stringify({ data: one }),
  },
  { name: 'duplicate ID', body: JSON.stringify({ data: [one, one] }) },
  {
    name: 'invalid ID',
    body: JSON.stringify({ data: [one, { status: 'ok', id: 'bad id\n' }] }),
  },
  ...[
    ['echoed registration token', tokenTwo],
    ['bare same-recipient token', 'synthetic-registration-2'],
    ['bare cross-recipient token', 'synthetic-registration-1'],
    ['embedded token body', 'prefix.synthetic-registration-1.suffix'],
  ].map(([name, id]) => ({
    name,
    body: JSON.stringify({ data: [one, { ...two, id }] }),
  })),
  {
    name: 'partial error',
    body: JSON.stringify({
      data: [
        one,
        { status: 'error', details: { error: 'DeviceNotRegistered' } },
      ],
    }),
  },
  {
    name: 'top-level error',
    body: JSON.stringify({ data: [one, two], errors: [{ code: 'error' }] }),
  },
  {
    name: 'escaped duplicate key',
    body: String.raw`{"data":[{"status":"error","sta\u0074us":"ok","id":"first"},{"status":"ok","id":"second"}]}`,
  },
])('holds $name without a second network attempt', async ({
  status,
  headers,
  url,
  body,
}) => {
  const signal = new AbortController().signal;
  const prepared = prepareJumiaWebOrderExpoAcceptance(work(), signal);
  send.mockResolvedValueOnce(wire(body ?? goodBody, { status, headers }, url));
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  ['foreign merchant', { merchantId: idOne }],
  ['inactive recipient', { active: false }],
  ['non-admin recipient', { appType: 'storefront' }],
  ['duplicate registration', { registrationId: idOne }],
  ['duplicate token', { token: tokenOne.replace('Expo', 'Exponent') }],
  ['invalid token', { token: 'not-a-token' }],
] as const)('does not prepare a %s', (_case, patch) => {
  const input = work();
  Object.assign(input.recipients[1], patch);
  expectUnprepared(input);
});

type Work = ReturnType<typeof work>;
function expectUnprepared(input: Work) {
  expect(
    prepareJumiaWebOrderExpoAcceptance(input, new AbortController().signal)
  ).toBeNull();
  expect(send).not.toHaveBeenCalled();
}

it.each([
  ['empty recipient set', { recipients: [] }],
  [
    'too many recipients',
    { recipients: Array(101).fill(work().recipients[0]) },
  ],
  [
    'oversized UTF-8 message',
    { message: { ...work().message, body: '🍊'.repeat(1000) } },
  ],
  ['expired claim', { claim: { ...work().claim, expiresAt: 0 } }],
] satisfies [
  string,
  Partial<Work>,
][])('does not prepare %s', (_case, patch) => {
  expectUnprepared({ ...work(), ...patch });
});

it('consumes a pre-send cancellation without attempting a POST', async () => {
  const controller = new AbortController();
  const signal = new AbortController().signal;
  const prepared = prepareJumiaWebOrderExpoAcceptance(work(), signal);
  controller.abort();
  await expect(prepared?.sendOnce(controller.signal)).resolves.toEqual(held);
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  expect(send).not.toHaveBeenCalled();
});

it('holds an indeterminate POST without retrying', async () => {
  const signal = new AbortController().signal;
  const prepared = prepareJumiaWebOrderExpoAcceptance(work(), signal);
  send.mockRejectedValueOnce(new Error('Synthetic interrupted response'));
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  expect(send).toHaveBeenCalledTimes(1);
});

it('cancels a valid-looking body that stalls before EOF', async () => {
  const controller = new AbortController();
  const signal = new AbortController().signal;
  const started = Promise.withResolvers<void>();
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>(
    {
      pull(stream) {
        started.resolve();
        stream.enqueue(new TextEncoder().encode(goodBody));
        controller.abort();
      },
      cancel,
    },
    { highWaterMark: 0 }
  );
  send.mockResolvedValueOnce(wire(body));
  const prepared = prepareJumiaWebOrderExpoAcceptance(
    work(),
    controller.signal
  );
  const result = prepared?.sendOnce(signal);
  await started.promise;
  await expect(result).resolves.toEqual(held);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

it('holds an otherwise complete reply after the monotonic claim deadline', async () => {
  let clock = 100;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const signal = new AbortController().signal;
  try {
    const prepared = prepareJumiaWebOrderExpoAcceptance(work(), signal);
    send.mockImplementationOnce(async () => {
      clock += 60_001;
      return wire(goodBody);
    });
    await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    now.mockRestore();
  }
});
