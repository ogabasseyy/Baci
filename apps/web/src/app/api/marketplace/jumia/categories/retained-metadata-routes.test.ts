import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaClient } from '@/lib/jumia/client';
import { GET as attributes } from '../attribute-sets/[attributeSetId]/route';
import { GET as brands } from '../brands/route';
import { GET as categories } from './route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  reserve: vi.fn(),
  send: vi.fn(),
  selected: true,
}));
vi.mock('@/lib/jumia/metadata-request', () => ({
  authorizeJumiaMetadata: mocks.auth,
}));
vi.mock('@/lib/jumia/jumia-quota-client', () => ({
  reserveJumiaRequestSlot: mocks.reserve,
}));
vi.mock('@/lib/jumia/jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: mocks.send,
}));
vi.mock('@/lib/jumia/retained-web-quota-enabled', () => ({
  get retainedWebQuotaEnabled() {
    return mocks.selected;
  },
}));

const id = '22222222-2222-4222-8222-222222222222';
const request = () =>
  new NextRequest('http://localhost/api?environment=staging');
const cases = [
  {
    operation: 'categories',
    get: categories,
    paths: ['/catalog/categories?page=1', '/catalog/categories?page=2'],
    body: { categories: [] },
  },
  {
    operation: 'brands',
    get: brands,
    paths: ['/catalog/brands?page=1', '/catalog/brands?page=2'],
    body: { brands: [] },
  },
  {
    operation: 'attributes',
    get: (r: NextRequest) =>
      attributes(r, { params: Promise.resolve({ attributeSetId: id }) }),
    paths: [`/catalog/attribute-sets/${id}`],
    body: { attributes: [] },
  },
] as const;

describe('authenticated metadata quota selection', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.selected = true;
    vi.stubEnv('JUMIA_ENVIRONMENT', 'production');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('legacy wire unavailable'))
    );
    mocks.auth.mockResolvedValue({
      client: new JumiaClient({
        merchantId: 'merchant',
        integrationId: 'integration',
        shopId: 'shop',
        marketplaceKey: 'jumia-ng',
        environment: 'production',
        clientId: 'client',
        accessToken: 'synthetic-access',
        refreshToken: 'synthetic-refresh',
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
      }),
      attributeSetId: id,
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it.each(cases)('charges and sends once per physical $operation GET', async ({
    get,
    paths,
    body,
  }) => {
    const events: string[] = [];
    mocks.reserve.mockImplementation(async () => {
      events.push('reserve');
      return {
        consume: () => {
          events.push('consume');
          return true;
        },
      };
    });
    mocks.send.mockImplementation(async (url: string, init: RequestInit) => {
      events.push(new URL(url).pathname + new URL(url).search);
      expect(new URL(url).origin).toBe('https://vendor-api.jumia.com');
      expect(init).toMatchObject({
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: 'Bearer synthetic-access' },
      });
      return Response.json({ ...body, page: { current: 1, totalOfPages: 2 } });
    });
    const response = await get(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject(body);
    expect(events).toEqual(
      paths.flatMap((path) => ['reserve', 'consume', path])
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it('refuses a second page without a permit and never returns a partial category list', async () => {
    mocks.reserve
      .mockResolvedValueOnce({ consume: () => true })
      .mockResolvedValueOnce(null);
    mocks.send.mockResolvedValueOnce(
      Response.json({ categories: [], page: { current: 1, totalOfPages: 2 } })
    );
    const result = await categories(request());
    expect(result.status).toBe(503);
    expect(await result.json()).not.toHaveProperty('categories');
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(
    cases
  )('refuses $operation without authorization before reserving or sending', async ({
    get,
  }) => {
    mocks.auth.mockResolvedValueOnce({
      response: new Response(null, { status: 403 }),
    });
    expect((await get(request())).status).toBe(403);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
