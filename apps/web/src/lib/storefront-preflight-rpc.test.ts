import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureServerException: vi.fn().mockResolvedValue(true),
}));

vi.mock('@/lib/posthog/server', () => ({
  captureServerException: mocks.captureServerException,
}));

import { createAbortSignalTimeout } from './abort-signal-timeout';
import { resetStorefrontPreflightRpcForTests } from './storefront-preflight-rpc';
import {
  callRpc,
  expectFailOpenReason,
  expectSkipReason,
} from './storefront-preflight-rpc.test-utils';

vi.mock('./abort-signal-timeout', { spy: true });

let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

describe('callStorefrontPreflightRpc', () => {
  beforeEach(() => {
    resetStorefrontPreflightRpcForTests();
    mocks.captureServerException.mockClear();
    vi.unstubAllEnvs();
    consoleWarnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('defaults the abort budget to 2 seconds (tail-event recovery, not a stall bound)', async () => {
    const rpcImpl = vi
      .fn()
      .mockResolvedValue({ data: [{ ok: true }], error: null });

    await callRpc('budget_default_fn', { p: 'budget' }, rpcImpl);

    expect(vi.mocked(createAbortSignalTimeout)).toHaveBeenCalledWith(2_000);
  });

  it('returns the single row when the rpc call succeeds', async () => {
    const rpcImpl = vi.fn().mockResolvedValue({
      data: [{ storefront_status: 'published' }],
      error: null,
    });

    const result = await callRpc('success_fn', { p_slug: 's' }, rpcImpl);

    expect(result).toEqual({
      data: { storefront_status: 'published' },
      attempt: expect.objectContaining({ outcome: 'success' }),
    });
    expect(rpcImpl).toHaveBeenCalledTimes(1);
  });

  it('collapses identical fn+args calls into one rpc invocation regardless of surface', async () => {
    const rpcImpl = vi
      .fn()
      .mockResolvedValue({ data: [{ ok: true }], error: null });
    const args = { p_identifier: 'memo-identifier', p_slug: 'memo-slug' };

    const first = await callRpc('memo_fn', args, rpcImpl, {
      surface: 'product-slug',
    });
    const second = await callRpc('memo_fn', args, rpcImpl, {
      surface: 'product-canonical',
    });

    expect(first).toEqual({
      data: { ok: true },
      attempt: expect.objectContaining({ outcome: 'success' }),
    });
    expect(second).toEqual({ data: { ok: true }, attempt: null });
    expect(rpcImpl).toHaveBeenCalledTimes(1);
  });

  it('issues a separate rpc call when the args differ', async () => {
    const rpcImpl = vi
      .fn()
      .mockResolvedValue({ data: [{ ok: true }], error: null });

    await callRpc('memo_fn_diff', { p_slug: 'a' }, rpcImpl);
    await callRpc('memo_fn_diff', { p_slug: 'b' }, rpcImpl);

    expect(rpcImpl).toHaveBeenCalledTimes(2);
  });

  it('does not memoize a non-timeout failed call, so a retry can succeed', async () => {
    const rpcImpl = vi
      .fn()
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'XX000', message: 'boom' },
      })
      .mockResolvedValueOnce({ data: [{ ok: true }], error: null });
    const args = { p_slug: 'retry-slug' };

    const first = await callRpc('retry_fn', args, rpcImpl);
    const second = await callRpc('retry_fn', args, rpcImpl);

    expect(first).toBeNull();
    expect(second).toEqual({
      data: { ok: true },
      attempt: expect.objectContaining({ outcome: 'success' }),
    });
    expect(rpcImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['AbortError', 'timeout'],
    ['TimeoutError', 'timeout'],
  ] as const)('classifies a %s rejection as reason %s', async (domExceptionName, reason) => {
    const rpcImpl = vi
      .fn()
      .mockRejectedValue(new DOMException('x', domExceptionName));

    const result = await callRpc(`abort_fn_${domExceptionName}`, {}, rpcImpl);

    expect(result).toBeNull();
    expectFailOpenReason(consoleWarnSpy, reason);
  });

  it('classifies a plain rejection as fetch-error and forwards its detail', async () => {
    const rpcImpl = vi.fn().mockRejectedValue(new Error('network down'));

    const result = await callRpc('fetch_error_fn', {}, rpcImpl);

    expect(result).toBeNull();
    expectFailOpenReason(consoleWarnSpy, 'fetch-error');
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      '[storefront-internal-preflight] fail-open',
      expect.objectContaining({ detail: 'Error network down' })
    );
  });

  it('classifies any other Postgres error code as has-error', async () => {
    const rpcImpl = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'no fn' },
    });

    const result = await callRpc('other_error_fn', {}, rpcImpl);

    expect(result).toBeNull();
    expectFailOpenReason(consoleWarnSpy, 'has-error');
  });

  it('re-classifies a supabase-js-resolved fetch failure as fetch-error and forwards diagnostics', async () => {
    const rpcImpl = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '', message: 'fetch failed' },
    });

    const result = await callRpc('resolved_fetch_fail_fn', {}, rpcImpl);

    expect(result).toBeNull();
    expectFailOpenReason(consoleWarnSpy, 'fetch-error');
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      '[storefront-internal-preflight] fail-open',
      expect.objectContaining({ detail: 'fetch failed' })
    );
  });

  it.each([
    ['a non-array, non-object payload', 'nonsense'],
    ['an empty rows array', [] as unknown[]],
  ])('classifies %s as a parse failure', async (_label, data) => {
    const rpcImpl = vi.fn().mockResolvedValue({ data, error: null });

    const result = await callRpc(
      `parse_fn_${JSON.stringify(data)}`,
      {},
      rpcImpl
    );

    expect(result).toBeNull();
    expectFailOpenReason(consoleWarnSpy, 'parse');
  });

  it('treats an allowed empty rows array as an unknown storefront without a parse incident', async () => {
    const rpcImpl = vi.fn().mockResolvedValue({ data: [], error: null });

    const result = await callRpc(
      'empty_unknown_fn',
      { p_identifier: 'unknown.example' },
      rpcImpl,
      {},
      { emptyResult: 'unknown' }
    );

    expect(result).toBeNull();
    expect(consoleWarnSpy).not.toHaveBeenCalledWith(
      '[storefront-internal-preflight] fail-open',
      expect.objectContaining({ reason: 'parse' })
    );
  });

  it('fails open without invoking rpcImpl when VERCEL_ENV is a non-production preview', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const rpcImpl = vi.fn();

    const result = await callRpc('preview_fn', {}, rpcImpl);

    expect(result).toBeNull();
    expect(rpcImpl).not.toHaveBeenCalled();
    expectFailOpenReason(consoleWarnSpy, 'no-base-url');
  });

  it('proceeds to invoke rpcImpl when VERCEL_ENV is production', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const rpcImpl = vi
      .fn()
      .mockResolvedValue({ data: [{ ok: true }], error: null });

    const result = await callRpc('prod_fn', { p_slug: 'prod-slug' }, rpcImpl);

    expect(result).toEqual({
      data: { ok: true },
      attempt: expect.objectContaining({ outcome: 'success' }),
    });
    expect(rpcImpl).toHaveBeenCalledTimes(1);
  });

  it('opens the circuit after 5 consecutive failures, captures the transition once, then skips the 6th call without invoking rpcImpl', async () => {
    const rpcImpl = vi.fn().mockRejectedValue(new Error('boom'));

    for (let i = 0; i < 5; i += 1) {
      const result = await callRpc('breaker_fn', { p: 'a' }, rpcImpl);
      expect(result).toBeNull();
    }

    expect(rpcImpl).toHaveBeenCalledTimes(5);
    const failOpenCalls = consoleWarnSpy.mock.calls.filter(
      ([message]: unknown[]) =>
        message === '[storefront-internal-preflight] fail-open'
    );
    // 5 per-failure warns + exactly 1 one-time "circuit-open" transition capture.
    expect(failOpenCalls).toHaveLength(6);
    expect(failOpenCalls[5][1]).toMatchObject({ reason: 'circuit-open' });
    // The transition capture joins the tripping attempt (same attempt_id as
    // the 5th failure's warn).
    expect(failOpenCalls[5][1]).toMatchObject({
      attemptId: (failOpenCalls[4][1] as Record<string, unknown>).attemptId,
    });
    expect((failOpenCalls[5][1] as Record<string, unknown>).attemptId).toMatch(
      /^[0-9a-f-]{36}$/i
    );

    const sixthResult = await callRpc('breaker_fn', { p: 'a' }, rpcImpl);

    expect(sixthResult).toBeNull();
    expect(rpcImpl).toHaveBeenCalledTimes(5);
    expectSkipReason(consoleWarnSpy, 'circuit-open');
  });

  it('captures only ONE PostHog exception on the tripping failure (not both timeout and circuit-open)', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    const rpcImpl = vi
      .fn()
      .mockRejectedValue(new DOMException('timed out', 'TimeoutError'));

    for (let i = 0; i < 5; i += 1) {
      await callRpc('posthog_trip_fn', { p_slug: `slug-${i}` }, rpcImpl, {
        surface: 'blog-post-status',
      });
    }
    await callRpc('posthog_trip_fn', { p_slug: 'slug-after-open' }, rpcImpl, {
      surface: 'blog-post-status',
    });

    await vi.waitFor(() =>
      expect(mocks.captureServerException).toHaveBeenCalledTimes(5)
    );
    await Promise.resolve();
    await Promise.resolve();

    // 4 'timeout' captures + 1 'circuit-open' capture (NOT 6!).
    expect(mocks.captureServerException).toHaveBeenCalledTimes(5);
    const reasons = mocks.captureServerException.mock.calls.map(
      ([, props]) => (props as { reason?: string }).reason
    );
    expect(reasons).toEqual([
      'timeout',
      'timeout',
      'timeout',
      'timeout',
      'circuit-open',
    ]);
    const fifthProps = mocks.captureServerException.mock.calls[4]?.[1] as {
      outcome?: string;
      attempt_id?: string;
    };
    expect(fifthProps.outcome).toBe('client-timeout');
    expect(fifthProps.attempt_id).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('allows only ONE half-open probe across concurrent distinct slugs and emits ONE exception when it fails', async () => {
    vi.useFakeTimers();
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    let rejectProbe!: (reason: unknown) => void;
    const rpcImpl = vi
      .fn()
      .mockRejectedValue(new DOMException('timed out', 'TimeoutError'));

    // Open the breaker with 5 consecutive timeouts.
    for (let i = 0; i < 5; i += 1) {
      await callRpc('stampede_fn', { p_slug: `init-${i}` }, rpcImpl, {
        surface: 'blog-post-status',
      });
    }
    await vi.waitFor(() =>
      expect(mocks.captureServerException).toHaveBeenCalledTimes(5)
    );
    mocks.captureServerException.mockClear();
    rpcImpl.mockClear();

    // Advance past the 30s breaker cooldown.
    await vi.advanceTimersByTimeAsync(30_000);

    // Next RPC hangs until explicitly rejected so concurrent requests overlap.
    rpcImpl.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectProbe = reject;
        })
    );

    const concurrent = Array.from({ length: 10 }, (_, index) =>
      callRpc('stampede_fn', { p_slug: `distinct-slug-${index}` }, rpcImpl, {
        surface: 'blog-post-status',
      })
    );
    await Promise.resolve();

    // Only ONE half-open probe executed; the other 9 fast-failed as open.
    expect(rpcImpl).toHaveBeenCalledTimes(1);

    rejectProbe(new DOMException('timed out', 'TimeoutError'));
    await expect(Promise.all(concurrent)).resolves.toEqual(
      Array(10).fill(null)
    );
    await vi.waitFor(() =>
      expect(mocks.captureServerException).toHaveBeenCalledTimes(1)
    );
    await Promise.resolve();
    await Promise.resolve();

    // Only 1 PostHog exception ('circuit-open'), NOT 'timeout' + 'circuit-open',
    // and NOT 10x stampede exceptions.
    expect(mocks.captureServerException).toHaveBeenCalledTimes(1);
    expect(mocks.captureServerException.mock.calls[0]?.[1]).toMatchObject({
      reason: 'circuit-open',
      outcome: 'client-timeout',
    });

    // Breaker is re-opened immediately: another call right after skips without RPC.
    await callRpc('stampede_fn', { p_slug: 'post-probe-skip' }, rpcImpl, {
      surface: 'blog-post-status',
    });
    expect(rpcImpl).toHaveBeenCalledTimes(1);
  });

  it('closes the breaker after a successful half-open probe', async () => {
    vi.useFakeTimers();
    const rpcImpl = vi
      .fn()
      .mockRejectedValue(new DOMException('timed out', 'TimeoutError'));

    for (let i = 0; i < 5; i += 1) {
      await callRpc('recover_fn', { p_slug: `fail-${i}` }, rpcImpl);
    }
    expect(rpcImpl).toHaveBeenCalledTimes(5);

    await vi.advanceTimersByTimeAsync(30_000);
    rpcImpl.mockResolvedValue({ data: [{ ok: true }], error: null });

    const probeResult = await callRpc(
      'recover_fn',
      { p_slug: 'probe-ok' },
      rpcImpl
    );
    expect(probeResult).toMatchObject({ data: { ok: true } });

    const followUp = await callRpc(
      'recover_fn',
      { p_slug: 'after-recovery' },
      rpcImpl
    );
    expect(followUp).toMatchObject({ data: { ok: true } });
    expect(rpcImpl).toHaveBeenCalledTimes(7);
  });
});
