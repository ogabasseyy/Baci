import { describe, expect, it, vi } from 'vitest';
import { createJumiaOrderSyncPost } from './job-handler';
import { POST } from './route';

vi.mock('@/env', () => ({
  getCronSecret: () => 'synthetic-secret',
}));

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
      signal: input.signal,
    });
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
