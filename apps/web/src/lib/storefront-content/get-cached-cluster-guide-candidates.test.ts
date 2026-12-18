import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedClusterGuideCandidates } from './get-cached-cluster-guide-candidates';

const mocks = vi.hoisted(() => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  createPublicClient: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheLife: mocks.cacheLife,
  cacheTag: mocks.cacheTag,
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: mocks.createPublicClient,
}));

type RpcResult = { data: unknown; error: unknown };

function createQuery(
  outcome: () => Promise<RpcResult>,
  { supportsRetry = true } = {}
) {
  const query = {
    abortSignal: vi.fn((_signal: AbortSignal) => query),
    retry: supportsRetry ? vi.fn((_enabled: boolean) => query) : undefined,
    // biome-ignore lint/suspicious/noThenProperty: mimics the thenable postgrest-js query builder
    then: (
      resolve: (value: RpcResult) => unknown,
      reject?: (reason: unknown) => unknown
    ) => outcome().then(resolve, reject),
  };
  return query;
}

const succeed = (data: unknown) => () => Promise.resolve({ data, error: null });

const post = { slug: 'iphone-buying-guide', title: 'iPhone buying guide' };

function sentRuleSlugs() {
  const args = mocks.rpc.mock.calls[0]?.[1] as {
    p_cluster_rules: { category_slug: string }[];
  };
  return args.p_cluster_rules.map((rule) => rule.category_slug);
}

describe('getCachedClusterGuideCandidates', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createPublicClient.mockReturnValue({ rpc: mocks.rpc });
    mocks.rpc.mockReturnValue(createQuery(succeed([post])));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('only coalesces overlapping reads of the exact merchant, category and query', async () => {
    const read = (
      merchant = 'store',
      category = 'smartphones',
      query = 'iphone'
    ) => getCachedClusterGuideCandidates(merchant, category, query);
    const rows = await Promise.all([
      read(),
      read(),
      read('other'),
      read('store', 'gaming'),
      read('store', 'smartphones', 'pixel'),
    ]);
    expect(rows).toEqual(Array(5).fill([post]));
    expect(mocks.rpc).toHaveBeenCalledTimes(4);
    await read();
    expect(mocks.rpc).toHaveBeenCalledTimes(5);
  });

  it('shares transient failures without retaining them', async () => {
    const error = new Error('timeout');
    mocks.rpc.mockReturnValueOnce(
      createQuery(async () => ({ data: null, error }))
    );
    const read = () =>
      getCachedClusterGuideCandidates('store', 'smartphones', 'iphone');
    const outcomes = await Promise.allSettled([read(), read()]);
    expect(outcomes.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    await expect(read()).resolves.toEqual([post]);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it('returns the rows for exactly the merchant, category and search query it was keyed on', async () => {
    await expect(
      getCachedClusterGuideCandidates('merchant-1', 'smartphones', '"iphone"')
    ).resolves.toEqual([post]);

    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_storefront_cluster_guide_candidates_v2',
      {
        p_category_slug: 'smartphones',
        p_cluster_rules: expect.any(Array),
        p_merchant_id: 'merchant-1',
        p_search_query: '"iphone"',
        p_limit: 64,
      }
    );
    expect(sentRuleSlugs()).toContain('smartphones');
  });

  it('derives the classifier rules from the category', async () => {
    await getCachedClusterGuideCandidates('merchant-1', 'gaming-laptops', '');

    expect(sentRuleSlugs()).toContain('gaming-laptops');
    expect(sentRuleSlugs()).not.toContain('gaming');
    expect(sentRuleSlugs()).not.toContain('laptops');
  });

  it('sends no classifier rules for an unsupported category', async () => {
    await getCachedClusterGuideCandidates('merchant-1', 'unknown', '');

    expect(sentRuleSlugs()).toEqual([]);
  });

  it('tags the cached entry so merchant content changes expire it', async () => {
    await getCachedClusterGuideCandidates('merchant-1', 'smartphones', '');

    expect(mocks.cacheLife).toHaveBeenCalledWith('blog');
    expect(mocks.cacheTag).toHaveBeenCalledWith(
      'blog-posts',
      'blog-content-links-merchant-1',
      'products-merchant-1',
      'features-merchant-1'
    );
  });

  it('makes one time-bounded attempt without PostgREST retries', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const query = createQuery(succeed([post]));
    mocks.rpc.mockReturnValue(query);

    await getCachedClusterGuideCandidates('merchant-1', 'smartphones', '');

    expect(mocks.createPublicClient).toHaveBeenCalledWith({
      clientInfo: 'baci-web-storefront-cluster-guides',
      timeoutMs: 5000,
    });
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(query.abortSignal).toHaveBeenCalledWith(
      timeout.mock.results[0]?.value
    );
    expect(query.retry).toHaveBeenCalledWith(false);
  });

  it('still reads when the query builder has no retry switch or cache APIs are disabled', async () => {
    mocks.cacheLife.mockImplementation(() => {
      throw new Error('cacheComponents is not enabled');
    });
    mocks.rpc.mockReturnValue(
      createQuery(succeed([post]), { supportsRetry: false })
    );

    await expect(
      getCachedClusterGuideCandidates('merchant-1', 'smartphones', '')
    ).resolves.toEqual([post]);
  });

  it('returns an empty list when the read succeeds without rows', async () => {
    mocks.rpc.mockReturnValue(createQuery(succeed(null)));

    await expect(
      getCachedClusterGuideCandidates('merchant-1', 'smartphones', '')
    ).resolves.toEqual([]);
  });

  it('throws a database error instead of returning an empty list to cache', async () => {
    const error = { code: '57014', message: 'statement timeout' };
    mocks.rpc.mockReturnValue(
      createQuery(() => Promise.resolve({ data: null, error }))
    );

    await expect(
      getCachedClusterGuideCandidates('merchant-1', 'smartphones', '')
    ).rejects.toBe(error);
  });

  it('lets a timed-out request escape to the caller', async () => {
    const timedOut = new DOMException('timed out', 'TimeoutError');
    mocks.rpc.mockReturnValue(createQuery(() => Promise.reject(timedOut)));

    await expect(
      getCachedClusterGuideCandidates('merchant-1', 'smartphones', '')
    ).rejects.toBe(timedOut);
  });
});
