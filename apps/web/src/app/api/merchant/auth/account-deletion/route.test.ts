import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkCsrfProtection } from '@/lib/csrf';
import { createClient } from '@/lib/supabase/server';

const mockHandleSaasDomainDeletion = vi.fn();

vi.mock('@/app/api/domains/[domain]/saas-deletion-handler', () => ({
  handleSaasDomainDeletion: (...args: unknown[]) =>
    mockHandleSaasDomainDeletion(...args),
}));

import { POST } from './route';

// Mock dependencies
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({
    getAll: () => [],
    get: () => null,
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(),
}));

describe('POST /api/merchant/auth/account-deletion', () => {
  let mockSupabase: any;
  let activeBindings: Array<{ domain_id: string; hostname: string }>;

  beforeEach(() => {
    vi.clearAllMocks();
    activeBindings = [];

    mockSupabase = {
      auth: {
        getUser: vi.fn(),
      },
      from: vi.fn((table: string) => {
        if (table === 'merchants') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: 'merchant-1' },
                  error: null,
                }),
              })),
            })),
          };
        }
        if (table === 'domain_provider_bindings') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: activeBindings,
                error: null,
              }),
            })),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
      rpc: vi.fn(),
    };

    (createClient as any).mockReturnValue(mockSupabase);
  });

  it('should fail if CSRF validation fails', async () => {
    // Mock CSRF failure
    (checkCsrfProtection as any).mockResolvedValue({
      valid: false,
      response: new Response(JSON.stringify({ error: 'Invalid CSRF token' }), {
        status: 403,
      }),
    });

    // Mock Auth success to ensure it's not failing on auth
    mockSupabase.auth.getUser.mockResolvedValue({
      data: { user: { id: 'user-123' } },
      error: null,
    });

    // Mock RPC success
    mockSupabase.rpc.mockResolvedValue({ error: null });

    const request = new NextRequest(
      'http://localhost/api/merchant/auth/account-deletion',
      {
        method: 'POST',
      }
    );

    const response = await POST(request);

    // Expect 403 Forbidden due to CSRF failure
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error).toBe('Invalid CSRF token');
  });

  it('should proceed if CSRF validation passes', async () => {
    // Mock CSRF success
    (checkCsrfProtection as any).mockResolvedValue({
      valid: true,
    });

    // Mock Auth success
    mockSupabase.auth.getUser.mockResolvedValue({
      data: { user: { id: 'user-123' } },
      error: null,
    });

    // Mock RPC success
    mockSupabase.rpc.mockResolvedValue({ error: null });

    const request = new NextRequest(
      'http://localhost/api/merchant/auth/account-deletion',
      {
        method: 'POST',
      }
    );

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(mockSupabase.rpc).toHaveBeenCalledWith('delete_current_user');
  });

  it('initiates SaaS domain cleanup and completes deletion when bindings release immediately, or returns 202 when cleanup is async', async () => {
    vi.mocked(checkCsrfProtection).mockResolvedValue({ valid: true });
    mockSupabase.auth.getUser.mockResolvedValue({
      data: { user: { id: 'user-123' } },
      error: null,
    });
    mockSupabase.rpc.mockResolvedValue({ error: null });
    activeBindings = [{ domain_id: 'dom-1', hostname: 'shop.example.com' }];

    // Immediate 200 release -> proceeds to delete_current_user
    mockHandleSaasDomainDeletion.mockResolvedValueOnce(
      NextResponse.json({ success: true, released: true }, { status: 200 })
    );
    const immediateRes = await POST(
      new NextRequest('http://localhost/api/merchant/auth/account-deletion', {
        method: 'POST',
      })
    );
    expect(immediateRes.status).toBe(200);
    expect(mockHandleSaasDomainDeletion).toHaveBeenCalledWith(
      expect.objectContaining({
        domainId: 'dom-1',
        merchantId: 'merchant-1',
        normalizedDomain: 'shop.example.com',
      })
    );
    expect(mockSupabase.rpc).toHaveBeenCalledWith('delete_current_user');

    // Async 202 cleanup -> returns non-2xx 409 without calling delete_current_user
    mockSupabase.rpc.mockClear();
    mockHandleSaasDomainDeletion.mockResolvedValueOnce(
      NextResponse.json({ success: true, released: false }, { status: 202 })
    );
    const asyncRes = await POST(
      new NextRequest('http://localhost/api/merchant/auth/account-deletion', {
        method: 'POST',
      })
    );
    const asyncBody = await asyncRes.json();
    expect(asyncRes.status).toBe(409);
    expect(asyncBody.code).toBe('CUSTOM_DOMAIN_CLEANUP_IN_PROGRESS');
    expect(mockSupabase.rpc).not.toHaveBeenCalled();
  });
});
