import { afterEach, describe, expect, it, vi } from 'vitest';
import { createJumiaOrderSyncPost } from './job-handler';
import { POST } from './route';

vi.mock('@/env', () => {
  throw new Error(
    'disabled order-sync route must not import environment secrets'
  );
});

const url = 'https://web.example.test/api/cron/jumia-order-sync';
const authorization = 'Bearer synthetic-secret';

function request(
  options: RequestInit = {},
  target = url,
  auth = authorization
) {
  return new Request(target, {
    method: 'POST',
    headers: { authorization: auth },
    ...options,
  });
}

function configure(
  overrides: Partial<Parameters<typeof createJumiaOrderSyncPost>[0]> = {}
) {
  const run = vi.fn().mockResolvedValue({ failed: false, stockHeld: 0 });
  return {
    handler: createJumiaOrderSyncPost({
      enabled: () => true,
      getCronSecret: () => 'synthetic-secret',
      getEnvironment: () => 'staging',
      run,
      ...overrides,
    }),
    run,
  };
}

describe('fixed Jumia order-sync cron', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('ships disabled and stops before reading configuration or constructing a job', async () => {
    expect((await POST(request())).status).toBe(503);
    const getCronSecret = vi.fn(() => {
      throw new Error('must not read disabled job configuration');
    });
    const { handler, run } = configure({ enabled: () => false, getCronSecret });
    expect((await handler(request())).status).toBe(503);
    expect(getCronSecret).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['bad bearer', request({}, url, 'Bearer invalid'), 401],
    [
      'legacy header only',
      request({ headers: { 'x-cron-secret': 'synthetic-secret' } }),
      401,
    ],
    ['wrong method', request({ method: 'GET' }), 405],
    ['tenant query', request({}, `${url}?merchant_id=untrusted`), 400],
    ['bare query', request({}, `${url}?`), 400],
    ['other path', request({}, `${url}/another-job`), 400],
    [
      'provider input',
      request({ body: '{"environment":"production","path":"/shops"}' }),
      400,
    ],
  ] as const)('rejects %s without starting work', async (_label, input, status) => {
    const { handler, run } = configure();
    expect((await handler(input)).status).toBe(status);
    expect(run).not.toHaveBeenCalled();
  });

  it('returns 400 for a malformed URL without starting work', async () => {
    // The standard constructor rejects this before the handler gets a Request.
    class NonstandardCronRequest extends Request {
      override get url() {
        return 'https://[';
      }
    }
    const { handler, run } = configure();
    const response = await handler(new NonstandardCronRequest(request()));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: 'invalid-request' });
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    '#fragment',
    '#',
  ])('rejects a constructed request ending in %s', async (suffix) => {
    const { handler, run } = configure();
    const input = request({}, `${url}${suffix}`);
    expect(input.url.endsWith(suffix)).toBe(true);
    const response = await handler(input);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: 'invalid-request' });
    expect(run).not.toHaveBeenCalled();
  });

  it('fails closed for missing credentials, invalid environment, or absent job composition', async () => {
    for (const options of [
      { getCronSecret: () => '' },
      { getEnvironment: () => 'staging.example.test' },
      { getEnvironment: undefined },
      { run: undefined },
    ]) {
      const { handler, run } = configure(options);
      expect((await handler(request())).status).toBe(503);
      expect(run).not.toHaveBeenCalled();
    }
  });

  it('logs only a fixed diagnostic on an unexpected job failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { handler } = configure({
      run: vi.fn().mockRejectedValue(new Error('private synthetic detail')),
    });

    expect((await POST(request())).status).toBe(503);
    expect(log).not.toHaveBeenCalled();
    const response = await handler(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      '[Jumia order sync] Unexpected scheduler failure'
    );
  });

  it('does not start work when the request was already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const { handler, run } = configure();
    expect((await handler(request({ signal: controller.signal }))).status).toBe(
      503
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('passes only server configuration and cancellation into a trusted job', async () => {
    const { handler, run } = configure();
    const input = request({
      headers: { authorization, 'x-merchant-id': 'untrusted' },
    });
    const reply = await handler(input);
    expect(reply.status).toBe(200);
    expect(run).toHaveBeenCalledExactlyOnceWith({
      environment: 'staging',
      signal: expect.any(AbortSignal),
    });
  });

  it('aborts after 30 seconds and waits for the job to settle before returning incomplete', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const completion = Promise.withResolvers<{
      failed: boolean;
      stockHeld: number;
    }>();
    const run = vi.fn(({ signal }: { signal: AbortSignal }) => {
      expect(signal.aborted).toBe(false);
      return completion.promise;
    });
    const { handler } = configure({ run });
    let responded = false;
    const reply = handler(request()).then((result) => {
      responded = true;
      return result;
    });
    const signal = run.mock.calls[0]?.[0].signal;

    await vi.advanceTimersByTimeAsync(29_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(responded).toBe(false);

    completion.resolve({ failed: false, stockHeld: 0 });
    const result = await reply;
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ status: 'incomplete', stockHeld: 0 });
  });

  it('rejects late success even when the deadline timer has not run', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const now = vi.spyOn(performance, 'now').mockReturnValue(100);
    const { handler } = configure({
      run: async () => {
        now.mockReturnValue(30_100);
        return { failed: false, stockHeld: 0 };
      },
    });

    const result = await handler(request());
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ status: 'incomplete', stockHeld: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates request cancellation without claiming a finished job', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const controller = new AbortController();
    const completion = Promise.withResolvers<{
      failed: boolean;
      stockHeld: number;
    }>();
    const run = vi.fn((_scope: { signal: AbortSignal }) => completion.promise);
    const { handler } = configure({ run });
    let responded = false;
    const reply = handler(request({ signal: controller.signal })).then(
      (result) => {
        responded = true;
        return result;
      }
    );

    controller.abort();
    expect(run.mock.calls[0]?.[0].signal.aborted).toBe(true);
    await Promise.resolve();
    expect(responded).toBe(false);

    completion.resolve({ failed: false, stockHeld: 0 });
    const result = await reply;
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ status: 'incomplete', stockHeld: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('surfaces a stock cutover hold or order failure without returning merchant or provider details', async () => {
    const run = vi.fn().mockResolvedValue({
      failed: false,
      stockHeld: 2,
      errors: ['merchant private detail'],
    });
    const { handler } = configure({ run });
    const blocked = await handler(request());
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toEqual({
      status: 'incomplete',
      stockHeld: 2,
    });

    run.mockRejectedValue(new Error('provider private detail'));
    const failed = await handler(request());
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ status: 'unavailable' });
  });
});
