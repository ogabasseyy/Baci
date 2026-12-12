import { beforeEach, expect, it, vi } from 'vitest';
import { tokenOne, wire } from './web-order-expo-acceptance.test-support';
import { readJumiaExpoReceipts } from './web-order-expo-receipts';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: send,
}));

beforeEach(() => send.mockReset());

const url = 'https://exp.host/--/api/v2/push/getReceipts';
const bearer = 'synthetic-configured-token';
const ok = { status: 'ok' };
const gone = { status: 'error', details: { error: 'DeviceNotRegistered' } };
const good = '{"data":{"a":{"status":"ok"}}}';
const signal = new AbortController().signal;

it.each([
  undefined,
  bearer,
])('looks up only real ticket IDs and restores the original mixed order %#', async (token) => {
  const ids = ['opaque_ticket-1', null, 'b:~+/=', null];
  const data = {
    'b:~+/=': {
      ...gone,
      message: 'synthetic provider text',
      details: { ...gone.details, expoPushToken: tokenOne },
    },
    'opaque_ticket-1': { ...ok, details: { id: 'provider-id' } },
  };
  send.mockResolvedValueOnce(
    wire(JSON.stringify({ data, errors: [] }), {}, url)
  );
  const result = readJumiaExpoReceipts(ids, signal, token);
  ids.reverse();
  await expect(result).resolves.toEqual([
    'ok',
    'DeviceNotRegistered',
    'DeviceNotRegistered',
    'DeviceNotRegistered',
  ]);
  expect(send).toHaveBeenCalledExactlyOnceWith(url, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: expect.any(AbortSignal),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer synthetic-configured-token' } : {}),
    },
    body: '{"ids":["opaque_ticket-1","b:~+/="]}',
  });
});

it('accepts the maximum batch and projects only receipt statuses', async () => {
  const ids = Array.from({ length: 100 }, (_, i) =>
    String(i).padStart(128, 'x')
  );
  const data = Object.fromEntries(ids.map((id) => [id, gone]));
  send.mockResolvedValueOnce(wire(JSON.stringify({ data }), {}, url));
  await expect(readJumiaExpoReceipts(ids, signal)).resolves.toEqual(
    Array(100).fill('DeviceNotRegistered')
  );
});

it.each([
  ['empty', []],
  ['no real IDs', [null, null]],
  ['over limit', ['a', ...Array(100).fill(null)]],
  ['repeated', ['a', null, 'a']],
  ['empty ID', ['a', '']],
  ['overlong', ['a'.repeat(129)]],
  ['whitespace', ['a\n']],
  ['push token', [tokenOne]],
  ['embedded credential', ['prefix.synthetic-configured-token.suffix']],
] as const)('does not request %s', async (_, ids) => {
  await expect(readJumiaExpoReceipts(ids, signal, bearer)).resolves.toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ' bad',
  'a\nb',
  'bad\n',
])('rejects malformed authorization before lookup %#', async (token) => {
  await expect(readJumiaExpoReceipts(['a'], signal, token)).resolves.toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ['missing', { data: { a: ok } }],
  ['wrong key', { data: { a: ok, c: ok } }],
  ['extra', { data: { a: ok, b: gone, c: ok } }],
  ['array', { data: [ok, gone] }],
  ['request error', { data: { a: ok, b: ok }, errors: [{ code: 'error' }] }],
  ['bad errors', { data: { a: ok, b: ok }, errors: null }],
  ['unknown status', { data: { a: ok, b: { status: 'pending' } } }],
  [
    'unknown error',
    {
      data: {
        a: ok,
        b: { ...gone, details: { error: 'MessageRateExceeded' } },
      },
    },
  ],
  ['unclassified error', { data: { a: ok, b: { status: 'error' } } }],
  ['contradictory ok', { data: { a: ok, b: { ...gone, status: 'ok' } } }],
  ['invalid message', { data: { a: ok, b: { ...gone, message: 1 } } }],
  [
    'oversized message',
    { data: { a: ok, b: { ...gone, message: 'é'.repeat(2049) } } },
  ],
  ['unexpected ticket', { data: { a: ok, b: { ...ok, id: 'ticket' } } }],
])('returns no partial result for %s', async (_, body) => {
  send.mockResolvedValueOnce(wire(JSON.stringify(body), {}, url));
  await expect(
    readJumiaExpoReceipts(['a', null, 'b'], signal)
  ).resolves.toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each<{
  name: string;
  status?: number;
  headers?: Record<string, string>;
  target?: string;
  body?: string;
}>([
  { name: 'auth rejection', status: 401 },
  { name: 'HTTP 421', status: 421 },
  { name: 'HTTP redirect', status: 307 },
  { name: 'different URL', target: 'https://different.invalid' },
  { name: 'range', headers: { 'content-range': 'bytes 0-5/300' } },
  { name: 'length mismatch', headers: { 'content-length': '123' } },
  { name: 'invalid length', headers: { 'content-length': `+${good.length}` } },
  { name: 'compressed', headers: { 'content-encoding': 'gzip' } },
  { name: 'not JSON', headers: { 'content-type': 'text/plain' } },
  { name: 'oversized', body: good.padStart(1_048_577, ' ') },
  { name: 'truncated', body: good.slice(0, -1) },
  {
    name: 'duplicate key',
    body: '{"data":{"a":{},"\\u0061":{"status":"ok"}}}',
  },
  {
    name: 'duplicate status',
    body: '{"data":{"a":{"status":"error","status":"ok"}}}',
  },
  {
    name: 'extra prototype key',
    body: '{"data":{"a":{"status":"ok"},"__proto__":{}}}',
  },
])('rejects $name without retrying', async ({
  status,
  headers,
  target,
  body,
}) => {
  send.mockResolvedValueOnce(
    wire(body ?? good, { status, headers }, target ?? url)
  );
  await expect(
    readJumiaExpoReceipts(['a'], signal, bearer)
  ).resolves.toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it('does not reissue an interrupted lookup', async () => {
  send.mockRejectedValueOnce(new Error('synthetic interruption'));
  await expect(readJumiaExpoReceipts(['a'], signal)).resolves.toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it('skips a cancelled lookup', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    readJumiaExpoReceipts(['a'], controller.signal)
  ).resolves.toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it('aborts the request and cancels a body interrupted before EOF', async () => {
  const controller = new AbortController();
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>(
    {
      pull(stream) {
        stream.enqueue(new TextEncoder().encode(good));
        controller.abort();
      },
      cancel,
    },
    { highWaterMark: 0 }
  );
  send.mockResolvedValueOnce(wire(body, {}, url));
  await expect(
    readJumiaExpoReceipts(['a'], controller.signal)
  ).resolves.toBeNull();
  expect(send.mock.calls[0]?.[1].signal.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('rejects a complete response after 15 seconds of monotonic time', async () => {
  let clock = 10;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  try {
    send.mockImplementationOnce(async () => {
      clock += 15_001;
      return wire(good, {}, url);
    });
    await expect(readJumiaExpoReceipts(['a'], signal)).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    now.mockRestore();
  }
});
