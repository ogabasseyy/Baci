import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetPlatformAdminAuthForPermission = vi.fn();
const mockCreateClient = vi.fn();
const mockCheckCsrfProtection = vi.fn();
const mockRevalidatePlatformBlog = vi.fn();

vi.mock('@/lib/platform-admin-auth', () => ({
  getPlatformAdminAuthForPermission: (...args: unknown[]) =>
    mockGetPlatformAdminAuthForPermission(...args),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: (...args: unknown[]) => mockCreateClient(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/cache-revalidation', () => ({
  revalidatePlatformBlog: (...args: unknown[]) =>
    mockRevalidatePlatformBlog(...args),
}));

const mockRpc = vi.fn();

import { POST } from './route';

describe('POST /api/admin/blog/posts seo_noindex forwarding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPlatformAdminAuthForPermission.mockResolvedValue({
      status: 'authenticated',
      user: { email: 'admin@baci.com', id: 'user-1' },
    });
    mockCheckCsrfProtection.mockResolvedValue({ valid: true, response: null });
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'post-1',
          slug: 'pruned-platform-post',
          title: 'Pruned Platform Post',
          seo_noindex: true,
        },
      ],
      error: null,
    });
    mockCreateClient.mockResolvedValue({ rpc: mockRpc });
  });

  it('forwards seo_noindex to mutate_platform_blog_post_create_atomic and returns it', async () => {
    const response = await POST(
      new NextRequest('http://localhost/api/admin/blog/posts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Pruned Platform Post',
          slug: 'pruned-platform-post',
          content: '<p>Low-signal article kept 200 OK with noindex,follow.</p>',
          status: 'draft',
          seo_noindex: true,
        }),
      })
    );

    expect(response.status).toBe(201);
    expect(mockRpc).toHaveBeenCalledWith(
      'mutate_platform_blog_post_create_atomic',
      expect.objectContaining({
        p_post_data: expect.objectContaining({
          seo_noindex: true,
          slug: 'pruned-platform-post',
        }),
      })
    );
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ seo_noindex: true })
    );
  });
});
