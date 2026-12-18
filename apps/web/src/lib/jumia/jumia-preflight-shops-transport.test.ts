import { afterEach, describe, expect, it, vi } from 'vitest';
import { createJumiaPreflightShopsTransport } from './jumia-preflight-shops-transport';

afterEach(() => void vi.restoreAllMocks());

const staging = 'https://vendor-api-staging.jumia.com';
const stagingUrl = `${staging}/shops`;
const scope = {
  merchantId: '9b38ab86-98bf-4d8b-8760-fa25a55592db',
  integrationId: 'e2e72b5d-aab2-47aa-b80a-ad1f0ac65c5e',
  authorizationId: '366be426-4c71-4ce4-81b5-f898b7700b61',
  environment: 'staging',
  origin: staging,
  shopId: 'Shop-42',
  businessClientCode: 'NG-Jumia',
  countryCode: 'NG',
} as const;
const shop = {
  id: 'Shop-42',
  name: 'Synthetic shop',
  email: 'shop@example.test',
  businessClients: [
    {
      code: 'NG-Jumia',
      name: 'Synthetic client',
      countryCode: 'NG',
      status: 'active',
      shortCode: 'JM',
    },
  ],
};
const encodedShop = JSON.stringify({ shops: [shop] });

function credential(tokenExpiresAt = Date.now() + 60_000) {
  return {
    ...scope,
    accessToken: 'synthetic.token-value',
    tokenExpiresAt,
  };
}

function budget(signal = new AbortController().signal) {
  return { signal, deadline: performance.now() + 10_000 };
}

function response(
  body: BodyInit = encodedShop,
  setup: ResponseInit & { url?: string; redirected?: boolean } = {}
) {
  const { url = stagingUrl, redirected = false, ...init } = setup;
  return Object.defineProperties(new Response(body, init), {
    url: { value: url },
    redirected: { value: redirected },
  });
}

function setup(expiresAt?: number) {
  const send = vi.fn(async (_url: string, _init: RequestInit) => response());
  return {
    send,
    admit: vi.fn(() => true),
    ...createJumiaPreflightShopsTransport(scope, credential(expiresAt), send),
  };
}

describe('createJumiaPreflightShopsTransport', () => {
  it.each([
    ['staging', 'https://vendor-api-staging.jumia.com'],
    ['production', 'https://vendor-api.jumia.com'],
  ] as const)('synchronously admits one bodyless %s GET to the fixed endpoint', async (environment, origin) => {
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      response(encodedShop, { url: `${origin}/shops` })
    );
    const admit = vi.fn(() => true);
    const target = { ...scope, environment, origin };
    const transport = createJumiaPreflightShopsTransport(
      target,
      { ...credential(), ...target },
      send
    );
    const result = transport.observe(budget(), admit);
    expect(send).toHaveBeenCalledExactlyOnceWith(`${origin}/shops`, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: expect.any(AbortSignal),
      headers: {
        Authorization: 'Bearer synthetic.token-value',
        Accept: 'application/json',
      },
    });
    expect(admit.mock.invocationCallOrder[0]).toBeLessThan(
      send.mock.invocationCallOrder[0] ?? 0
    );
    await expect(result).resolves.toBe(true);
    await expect(transport.observe(budget(), admit)).resolves.toBe(false);
    expect(admit).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    { merchantId: '887d538e-6da2-4a31-aac6-6820a52ea5d1' },
    { integrationId: '887d538e-6da2-4a31-aac6-6820a52ea5d1' },
    { authorizationId: '887d538e-6da2-4a31-aac6-6820a52ea5d1' },
    { environment: 'production' as const },
    { origin: 'https://vendor-api.jumia.com' },
    { shopId: 'shop-42' },
    { businessClientCode: ' NG-Jumia ' },
    { countryCode: 'GH' as 'NG' },
    { accessToken: '' },
    { accessToken: 'invalid\r\nheader' },
    { tokenExpiresAt: 0 },
    { tokenExpiresAt: Number.POSITIVE_INFINITY },
  ])('rejects a mismatched or unusable credential without admission: %j', async (override) => {
    const { send, admit } = setup();
    const transport = createJumiaPreflightShopsTransport(
      scope,
      { ...credential(), ...override },
      send
    );
    await expect(transport.observe(budget(), admit)).resolves.toBe(false);
    expect(admit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { hasCredential: false },
    { hasSend: false },
    { patch: { environment: undefined } },
    { patch: { origin: 'https://foreign.test' } },
  ])('rejects absent dependencies and unsupported destinations: %j', async ({
    hasCredential,
    hasSend,
    patch,
  }) => {
    const { send, admit } = setup();
    const createUntyped = createJumiaPreflightShopsTransport as (
      ...args: unknown[]
    ) => ReturnType<typeof createJumiaPreflightShopsTransport>;
    const transport = createUntyped(
      { ...scope, ...patch },
      hasCredential === false ? undefined : { ...credential(), ...patch },
      hasSend === false ? undefined : send
    );
    await expect(transport.observe(budget(), admit)).resolves.toBe(false);
    expect(admit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    () => false,
    () => {
      throw new Error('synthetic quota failure');
    },
    () => Promise.resolve(true),
    () => Promise.reject(new Error('invalid async quota port')),
  ])('cannot send or reuse an observation denied by the synchronous quota callback', async (decision) => {
    const { send, observe, admit } = setup();
    await expect(observe(budget(), decision as () => boolean)).resolves.toBe(
      false
    );
    await expect(observe(budget(), admit)).resolves.toBe(false);
    expect(admit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER,
    'aborted',
  ])('does not admit an invalid budget (%s)', async (deadline) => {
    const { send, admit, observe } = setup();
    const limit =
      typeof deadline === 'number'
        ? { ...budget(), deadline }
        : budget(AbortSignal.abort());
    await expect(observe(limit, admit)).resolves.toBe(false);
    expect(admit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    'abort',
    'clock rollback after token expiry',
  ])('does not send when %s occurs during admission', async (reason) => {
    const wall = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const monotonic = vi.spyOn(performance, 'now').mockReturnValue(100);
    const { send, observe } = setup(10_025);
    const abort = new AbortController();
    const admit = vi.fn(() => {
      if (reason === 'abort') abort.abort();
      else {
        wall.mockReturnValue(9000);
        monotonic.mockReturnValue(155);
      }
      return true;
    });
    await expect(observe(budget(abort.signal), admit)).resolves.toBe(false);
    expect(admit).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not spend twice when an admitted request is still in flight', async () => {
    const { send, admit, observe } = setup();
    const abort = new AbortController();
    send.mockImplementation(() => new Promise(() => undefined));
    const pending = observe(budget(abort.signal), admit);
    await expect(observe(budget(), admit)).resolves.toBe(false);
    abort.abort();
    await expect(pending).resolves.toBe(false);
    expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(admit).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it('aborts at the deadline even if send ignores cancellation and discards late responses', async () => {
    const { send, admit, observe } = setup();
    const late = Promise.withResolvers<Response>();
    const cancel = vi.fn();
    send.mockReturnValue(late.promise);
    const pending = observe(
      { ...budget(), deadline: performance.now() + 100 },
      admit
    );
    await expect(pending).resolves.toBe(false);
    expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    late.resolve(response(new ReadableStream({ cancel })));
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    { status: 302 },
    { status: 401 },
    { redirected: true },
    { url: 'https://foreign.test/shops' },
    { url: `${stagingUrl}?unexpected=1` },
    { url: '' },
    { headers: { 'content-length': '1048577' } },
  ])('rejects and discards a nonexact response without replay: %j', async (init) => {
    const { send, observe, admit } = setup();
    const cancel = vi.fn();
    send.mockResolvedValue(response(new ReadableStream({ cancel }), init));
    await expect(observe(budget(), admit)).resolves.toBe(false);
    await expect(observe(budget(), admit)).resolves.toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    ['malformed JSON', '{broken'],
    ['wrong shop', JSON.stringify([{ ...shop, id: 'shop-42' }])],
    ['malformed UTF-8', new Uint8Array([0xff])],
    ['decoded bytes over limit', ` ${encodedShop}${' '.repeat(1_048_576)}`],
    [
      'excessive JSON nodes',
      JSON.stringify([{ ...shop, extra: Array(8192).fill(0) }]),
    ],
  ] as const)('cannot attest %s', async (_label, body) => {
    const { send, observe, admit } = setup();
    send.mockResolvedValue(response(body));
    await expect(observe(budget(), admit)).resolves.toBe(false);
    expect(send).toHaveBeenCalledOnce();
  });

  it('sanitizes a send failure without retrying', async () => {
    const { send, observe, admit } = setup();
    send.mockRejectedValue(new Error('synthetic upstream error details'));
    await expect(observe(budget(), admit)).resolves.toBe(false);
    await expect(observe(budget(), admit)).resolves.toBe(false);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    'abort',
    'expiry',
  ])('discards a stream interrupted by %s', async (reason) => {
    const wall = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const { send, admit, observe } = setup(11_000);
    const abort = new AbortController();
    const cancel = vi.fn(() => new Promise<void>(() => undefined));
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (reason === 'abort') abort.abort();
          else wall.mockReturnValue(11_000);
          controller.enqueue(new TextEncoder().encode(encodedShop));
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    send.mockResolvedValue(response(stream));
    await expect(observe(budget(abort.signal), admit)).resolves.toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
  });
});
