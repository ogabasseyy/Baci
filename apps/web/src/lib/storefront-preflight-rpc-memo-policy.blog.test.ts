import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callStorefrontPreflightRpc,
  resetStorefrontPreflightRpcForTests,
} from './storefront-preflight-rpc';
import { context } from './storefront-preflight-rpc.test-utils';
import {
  ACTIVE_MEMO_TTL_MS,
  getStorefrontPreflightMemoWriteDecision,
} from './storefront-preflight-rpc-memo-policy';

const VALID_BLOG_POST_ROW = {
  storefront_status: 'published',
  blog_enabled: true,
  live_present: true,
  redirect_target_slug: null,
};

describe('getStorefrontPreflightMemoWriteDecision for blog-post-status', () => {
  beforeEach(() => {
    resetStorefrontPreflightRpcForTests();
    vi.unstubAllEnvs();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('gives published live blog post rows 60s, non-published/missing/redirect/disabled rows default TTL, and rejects invalid rows', () => {
    expect(
      getStorefrontPreflightMemoWriteDecision(
        'get_storefront_blog_post_status',
        VALID_BLOG_POST_ROW
      )
    ).toEqual({ shouldMemoize: true, ttlMs: ACTIVE_MEMO_TTL_MS });

    expect(
      getStorefrontPreflightMemoWriteDecision(
        'get_storefront_blog_post_status',
        { ...VALID_BLOG_POST_ROW, storefront_status: 'unpublished' }
      )
    ).toEqual({ shouldMemoize: true });

    expect(
      getStorefrontPreflightMemoWriteDecision(
        'get_storefront_blog_post_status',
        { ...VALID_BLOG_POST_ROW, storefront_status: 'unknown' }
      )
    ).toEqual({ shouldMemoize: true });

    expect(
      getStorefrontPreflightMemoWriteDecision(
        'get_storefront_blog_post_status',
        { ...VALID_BLOG_POST_ROW, blog_enabled: false }
      )
    ).toEqual({ shouldMemoize: true });

    expect(
      getStorefrontPreflightMemoWriteDecision(
        'get_storefront_blog_post_status',
        { ...VALID_BLOG_POST_ROW, live_present: false }
      )
    ).toEqual({ shouldMemoize: true });

    expect(
      getStorefrontPreflightMemoWriteDecision(
        'get_storefront_blog_post_status',
        {
          ...VALID_BLOG_POST_ROW,
          live_present: false,
          redirect_target_slug: 'new-slug',
        }
      )
    ).toEqual({ shouldMemoize: true });

    expect(
      getStorefrontPreflightMemoWriteDecision(
        'get_storefront_blog_post_status',
        { invalid: true }
      )
    ).toEqual({ shouldMemoize: false });
  });

  it('caches published+live_present verdicts for 60s and missing/redirect/unpublished/disabled verdicts for 3s', async () => {
    vi.useFakeTimers();
    const liveRpc = vi.fn().mockResolvedValue({
      data: [VALID_BLOG_POST_ROW],
      error: null,
    });
    const missingRpc = vi.fn().mockResolvedValue({
      data: [{ ...VALID_BLOG_POST_ROW, live_present: false }],
      error: null,
    });
    const redirectRpc = vi.fn().mockResolvedValue({
      data: [
        {
          ...VALID_BLOG_POST_ROW,
          live_present: false,
          redirect_target_slug: 'renamed-post',
        },
      ],
      error: null,
    });
    const unpublishedRpc = vi.fn().mockResolvedValue({
      data: [{ ...VALID_BLOG_POST_ROW, storefront_status: 'unpublished' }],
      error: null,
    });
    const disabledBlogRpc = vi.fn().mockResolvedValue({
      data: [{ ...VALID_BLOG_POST_ROW, blog_enabled: false }],
      error: null,
    });

    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'live-post' },
      { failOpenContext: context(), rpcImpl: liveRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'missing-post' },
      { failOpenContext: context(), rpcImpl: missingRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'old-post' },
      { failOpenContext: context(), rpcImpl: redirectRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'draft.example', p_post_slug: 'draft-store-post' },
      { failOpenContext: context(), rpcImpl: unpublishedRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'disabled.example', p_post_slug: 'disabled-blog-post' },
      { failOpenContext: context(), rpcImpl: disabledBlogRpc }
    );

    vi.advanceTimersByTime(2_000);
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'live-post' },
      { failOpenContext: context(), rpcImpl: liveRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'missing-post' },
      { failOpenContext: context(), rpcImpl: missingRpc }
    );
    expect(liveRpc).toHaveBeenCalledTimes(1);
    expect(missingRpc).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2_000); // 4s total -> non-live 3s verdicts expired, live 60s cached
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'live-post' },
      { failOpenContext: context(), rpcImpl: liveRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'missing-post' },
      { failOpenContext: context(), rpcImpl: missingRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'old-post' },
      { failOpenContext: context(), rpcImpl: redirectRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'draft.example', p_post_slug: 'draft-store-post' },
      { failOpenContext: context(), rpcImpl: unpublishedRpc }
    );
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'disabled.example', p_post_slug: 'disabled-blog-post' },
      { failOpenContext: context(), rpcImpl: disabledBlogRpc }
    );
    expect(liveRpc).toHaveBeenCalledTimes(1);
    expect(missingRpc).toHaveBeenCalledTimes(2);
    expect(redirectRpc).toHaveBeenCalledTimes(2);
    expect(unpublishedRpc).toHaveBeenCalledTimes(2);
    expect(disabledBlogRpc).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(57_000); // 61s total -> live 60s verdict expired
    await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'live-post' },
      { failOpenContext: context(), rpcImpl: liveRpc }
    );
    expect(liveRpc).toHaveBeenCalledTimes(2);
  });

  it('does not memoize schema-invalid get_storefront_blog_post_status rows', async () => {
    const rpcImpl = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ invalid: true }], error: null })
      .mockResolvedValueOnce({ data: [VALID_BLOG_POST_ROW], error: null });

    const first = await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'post' },
      { failOpenContext: context(), rpcImpl }
    );
    const second = await callStorefrontPreflightRpc(
      'get_storefront_blog_post_status',
      { p_identifier: 'ogabassey.com', p_post_slug: 'post' },
      { failOpenContext: context(), rpcImpl }
    );

    expect(first?.data).toEqual({ invalid: true });
    expect(second?.data).toEqual(VALID_BLOG_POST_ROW);
    expect(second?.attempt).not.toBeNull();
    expect(rpcImpl).toHaveBeenCalledTimes(2);
  });
});
