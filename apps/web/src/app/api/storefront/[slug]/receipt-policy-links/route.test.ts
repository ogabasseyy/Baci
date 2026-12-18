import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyRateLimit } from '@/lib/rate-limit';
import { loadPublicDocumentPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { GET } from './route';

vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual: typeof import('@/lib/rate-limit') = await importOriginal();
  return { ...actual, applyRateLimit: vi.fn() };
});

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  loadPublicDocumentPolicyLinks: vi.fn(),
}));

function requestPolicyLinks(slug: string) {
  return GET(new NextRequest('https://usebaci.com'), {
    params: Promise.resolve({ slug }),
  });
}

describe('public receipt policy links', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(applyRateLimit).mockResolvedValue({
      allowed: true,
      limit: 60,
      remaining: 59,
      resetTime: Date.now() + 60_000,
    });
  });

  it('returns the links for the requested store', async () => {
    const links = {
      receiptPolicyLinks: { warranty: 'https://store.example.com/warranty' },
      proformaPolicyLinks: { terms: 'https://store.example.com/terms' },
    };
    vi.mocked(loadPublicDocumentPolicyLinks).mockResolvedValue(links);

    const response = await requestPolicyLinks('store');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(links);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(loadPublicDocumentPolicyLinks).toHaveBeenCalledWith('store');
  });

  it('rejects rate-limited requests before reading merchant data', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce({
      allowed: false,
      limit: 60,
      remaining: 0,
      resetTime: Date.now() + 60_000,
    });

    expect((await requestPolicyLinks('store')).status).toBe(429);
    expect(loadPublicDocumentPolicyLinks).not.toHaveBeenCalled();
  });

  it('returns an empty object when there are no links', async () => {
    vi.mocked(loadPublicDocumentPolicyLinks).mockResolvedValueOnce({});
    const response = await requestPolicyLinks('store');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
  });

  it('rejects invalid slugs before the lookup', async () => {
    expect((await requestPolicyLinks('../store')).status).toBe(400);
    expect(loadPublicDocumentPolicyLinks).not.toHaveBeenCalled();
  });
});
