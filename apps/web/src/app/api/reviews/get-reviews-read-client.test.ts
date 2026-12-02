import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getReviewsReadClient } from './get-reviews-read-client';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  createClient: vi.fn(),
  createPublicClient: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: () => mocks.cookies(),
}));

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: (...args: unknown[]) => mocks.createPublicClient(...args),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: (...args: unknown[]) => mocks.createClient(...args),
}));

describe('getReviewsReadClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses the stateless public client for public storefront review reads', async () => {
    const publicClient = { from: vi.fn() };
    mocks.createPublicClient.mockReturnValue(publicClient);

    const client = await getReviewsReadClient(false);

    expect(client).toBe(publicClient);
    expect(mocks.createPublicClient).toHaveBeenCalledWith({
      clientInfo: 'baci-web-public-reviews',
    });
    expect(mocks.cookies).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('uses the cookie-backed server client for authenticated dashboard reads', async () => {
    const cookieStore = { get: vi.fn() };
    const serverClient = { auth: { getUser: vi.fn() }, from: vi.fn() };
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.createClient.mockReturnValue(serverClient);

    const client = await getReviewsReadClient(true);

    expect(client).toBe(serverClient);
    expect(mocks.cookies).toHaveBeenCalledTimes(1);
    expect(mocks.createClient).toHaveBeenCalledWith(cookieStore);
    expect(mocks.createPublicClient).not.toHaveBeenCalled();
  });
});
