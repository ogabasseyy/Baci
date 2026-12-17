import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAbortSignalTimeout } from './abort-signal-timeout';
import {
  removeNativeAbortSignalTimeout,
  restoreAbortSignalTimeout,
} from './abort-signal-timeout.test-utils';
import { resolveStorefrontBlogPostStatus } from './storefront-blog-post-status';
import {
  resetStorefrontPreflightRpcForTests,
  type StorefrontPreflightRpcImpl,
  type StorefrontPreflightRpcResult,
} from './storefront-preflight-rpc';

vi.mock('./abort-signal-timeout', { spy: true });

const BASE_OPTIONS = {
  origin: 'https://ogabassey.com',
  secret: 'internal-secret',
  postSlug: 'iphone-16-review',
};

describe('resolveStorefrontBlogPostStatus preflight timeout handling', () => {
  beforeEach(() => {
    resetStorefrontPreflightRpcForTests();
    delete process.env.VERCEL_ENV;
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    restoreAbortSignalTimeout();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('defaults the blog-post-status RPC timeout budget to 4 seconds', async () => {
    const rpcImpl = vi.fn().mockResolvedValue({
      data: [
        {
          storefront_status: 'published',
          blog_enabled: true,
          live_present: true,
          redirect_target_slug: null,
        },
      ],
      error: null,
    });

    await expect(
      resolveStorefrontBlogPostStatus({
        ...BASE_OPTIONS,
        identifier: 'default-timeout.example',
        rpcImpl,
      })
    ).resolves.toEqual({ kind: 'present-or-unknown' });

    expect(vi.mocked(createAbortSignalTimeout)).toHaveBeenCalledWith(4_000);
  });

  it('allows a slow blog-post-status RPC response within the 4s headroom', async () => {
    removeNativeAbortSignalTimeout();
    vi.useFakeTimers();

    let resolveRpc: (result: StorefrontPreflightRpcResult) => void = () => {
      throw new Error('slow RPC resolver was not initialized');
    };
    const rpcImpl: StorefrontPreflightRpcImpl = vi.fn(
      (_fn: string, _args: Record<string, string>, signal: AbortSignal) =>
        new Promise<StorefrontPreflightRpcResult>((resolve, reject) => {
          const rejectOnAbort = () => {
            reject(
              new DOMException('The operation was aborted.', 'AbortError')
            );
          };

          if (signal.aborted) {
            rejectOnAbort();
            return;
          }

          signal.addEventListener('abort', rejectOnAbort, { once: true });
          resolveRpc = (result) => {
            signal.removeEventListener('abort', rejectOnAbort);
            resolve(result);
          };
        })
    );

    const resultPromise = resolveStorefrontBlogPostStatus({
      ...BASE_OPTIONS,
      identifier: 'slow-blog-post.example',
      rpcImpl,
    });

    await vi.advanceTimersByTimeAsync(3_250);
    resolveRpc({
      data: [
        {
          storefront_status: 'published',
          blog_enabled: true,
          live_present: false,
          redirect_target_slug: null,
        },
      ],
      error: null,
    });

    await expect(resultPromise).resolves.toEqual({ kind: 'missing' });
    expect(vi.mocked(createAbortSignalTimeout)).toHaveBeenCalledWith(4_000);
  });

  it('respects a caller-supplied timeoutMs override', async () => {
    const rpcImpl = vi.fn().mockResolvedValue({
      data: [
        {
          storefront_status: 'published',
          blog_enabled: true,
          live_present: true,
          redirect_target_slug: null,
        },
      ],
      error: null,
    });

    await expect(
      resolveStorefrontBlogPostStatus({
        ...BASE_OPTIONS,
        identifier: 'custom-timeout.example',
        timeoutMs: 1_250,
        rpcImpl,
      })
    ).resolves.toEqual({ kind: 'present-or-unknown' });

    expect(vi.mocked(createAbortSignalTimeout)).toHaveBeenCalledWith(1_250);
  });
});
