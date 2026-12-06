import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCookies = vi.fn();
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
const mockLoadRequest = vi.fn();

vi.mock('next/headers', () => ({
  cookies: () => mockCookies(),
}));

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => ({})),
}));

vi.mock('@/lib/payments/pay-for-me-request', () => ({
  loadStorefrontPayForMeRequest: (...args: unknown[]) =>
    mockLoadRequest(...args),
}));

vi.mock('./PayForMePageClient', () => ({
  PayForMePageClient: ({
    initialReference,
  }: {
    initialReference: string | null;
  }) => <div data-testid="pfm-client">ref:{initialReference ?? 'none'}</div>,
}));

import PayForMePage, { generateMetadata } from './page';

describe('PayForMePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookies.mockResolvedValue({});
  });

  it('generates noindex metadata with requester display name', async () => {
    mockLoadRequest.mockResolvedValue({
      requester_display_name: 'Ada O.',
      merchant: { business_name: 'Ogabassey' },
    });

    const meta = await generateMetadata({
      params: Promise.resolve({
        slug: 'ogabassey',
        token: 'pfm_0123456789abcdef0123456789abcdef',
      }),
    });

    expect(meta.title).toContain('Ada O. wants you to pay for their order');
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it('calls notFound when the request cannot be loaded', async () => {
    mockLoadRequest.mockResolvedValue(null);

    await expect(
      PayForMePage({
        params: Promise.resolve({
          slug: 'ogabassey',
          token: 'pfm_missing',
        }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
  });

  it('renders PayForMePageClient with trimmed reference query param', async () => {
    mockLoadRequest.mockResolvedValue({
      requester_display_name: 'Ada O.',
      merchant: { business_name: 'Ogabassey' },
    });

    const element = await PayForMePage({
      params: Promise.resolve({
        slug: 'ogabassey',
        token: 'pfm_0123456789abcdef0123456789abcdef',
      }),
      searchParams: Promise.resolve({ reference: '  PFM-REF-1  ' }),
    });
    render(element);

    expect(screen.getByTestId('pfm-client')).toHaveTextContent('ref:PFM-REF-1');
  });
});
