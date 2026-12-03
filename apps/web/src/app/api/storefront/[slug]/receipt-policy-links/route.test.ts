import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPublicReceiptPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { GET } from './route';

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  loadPublicReceiptPolicyLinks: vi.fn(),
}));

function requestPolicyLinks(slug: string) {
  return GET(new Request('https://usebaci.com'), {
    params: Promise.resolve({ slug }),
  });
}

describe('public receipt policy links', () => {
  beforeEach(() => vi.resetAllMocks());

  it('returns the links for the requested store', async () => {
    const links = { warranty: 'https://store.example.com/warranty' };
    vi.mocked(loadPublicReceiptPolicyLinks).mockResolvedValue(links);

    const response = await requestPolicyLinks('store');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(links);
    expect(loadPublicReceiptPolicyLinks).toHaveBeenCalledWith('store');
  });

  it('returns an empty object when there are no links', async () => {
    const response = await requestPolicyLinks('store');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
  });

  it('rejects invalid slugs before the lookup', async () => {
    expect((await requestPolicyLinks('../store')).status).toBe(400);
    expect(loadPublicReceiptPolicyLinks).not.toHaveBeenCalled();
  });
});
