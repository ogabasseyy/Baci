import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const mockAuthenticateApiRequest = vi.fn();
const mockGetMerchantForApiRequest = vi.fn();
const mockHasPermission = vi.fn();
const mockRpc = vi.fn();
const setHeader = vi.fn().mockReturnThis();
const DEFAULT_MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) =>
    mockGetMerchantForApiRequest(...args),
  toUserAccess: (context: { merchantId: string; staffAccess: object }) => ({
    merchantId: context.merchantId,
    ...context.staffAccess,
  }),
}));
const { PATCH } = await import('./route');
function createPatchRequest(body: Record<string, unknown>): NextRequest {
  return new Request('http://localhost/api/merchant/settings', {
    method: 'PATCH',
    body: JSON.stringify({
      merchantId: DEFAULT_MERCHANT_ID,
      ...body,
    }),
    headers: {
      'Content-Type': 'application/json',
    },
  }) as unknown as NextRequest;
}
describe('PATCH /api/merchant/settings social media', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true, response: null });
    mockAuthenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase: {
        rpc: (...args: unknown[]) =>
          Object.assign(mockRpc(...args), { setHeader }),
      },
    });
    mockGetMerchantForApiRequest.mockResolvedValue({
      merchantId: DEFAULT_MERCHANT_ID,
      staffAccess: {
        isOwner: true,
        isStaff: false,
        permissions: {},
        role: 'owner',
      },
    });
    mockHasPermission.mockReturnValue(true);
    mockRpc.mockResolvedValue({
      data: { id: DEFAULT_MERCHANT_ID, social_media: null },
      error: null,
    });
  });
  it('merges a partial social payload over existing handles so untouched ones survive', async () => {
    const response = await PATCH(
      createPatchRequest({
        // Only Instagram is being changed in this partial payload.
        social_media: { instagram: '@newinsta' },
      })
    );
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('update_merchant_social_media', {
      p_clear: false,
      p_merchant_id: DEFAULT_MERCHANT_ID,
      p_settings: {},
      p_social_media: { instagram: '@newinsta' },
    });
  });
  it('fails closed when the atomic social_media update fails', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'rpc failure' },
    });
    const response = await PATCH(
      createPatchRequest({ social_media: { instagram: '@newinsta' } })
    );
    expect(response.status).toBe(500);
  });
  it('clears all social handles when clear_social_media is true', async () => {
    const response = await PATCH(
      createPatchRequest({ social_media: {}, clear_social_media: true })
    );
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('update_merchant_social_media', {
      p_clear: true,
      p_merchant_id: DEFAULT_MERCHANT_ID,
      p_settings: {},
      p_social_media: {},
    });
  });
  it('honors clear_social_media even when social_media is omitted', async () => {
    const response = await PATCH(
      createPatchRequest({ clear_social_media: true })
    );
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('update_merchant_social_media', {
      p_clear: true,
      p_merchant_id: DEFAULT_MERCHANT_ID,
      p_settings: {},
      p_social_media: {},
    });
  });
  it('treats the full 12-key all-blank payload as an explicit clear', async () => {
    const social_media = {
      twitter: '',
      facebook: '',
      instagram: '',
      tiktok: '',
      youtube: '',
      pinterest: '',
      linkedin: '',
      snapchat: '',
      github: '',
      crunchbase: '',
      wikidata: '',
      wikipedia: '',
    };
    const response = await PATCH(createPatchRequest({ social_media }));
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('update_merchant_social_media', {
      p_clear: true,
      p_merchant_id: DEFAULT_MERCHANT_ID,
      p_settings: {},
      p_social_media: social_media,
    });
  });
  it('keeps p_clear false when only legacy social keys are blank so omitted authority profiles survive', async () => {
    const social_media = {
      twitter: '',
      facebook: '',
      instagram: '',
      tiktok: '',
      youtube: '',
      pinterest: '',
      linkedin: '',
      snapchat: '',
    };
    const response = await PATCH(createPatchRequest({ social_media }));
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('update_merchant_social_media', {
      p_clear: false,
      p_merchant_id: DEFAULT_MERCHANT_ID,
      p_settings: {},
      p_social_media: social_media,
    });
  });
  it('sends partial blank handles to the atomic merge without the clear flag', async () => {
    const response = await PATCH(
      createPatchRequest({
        // Errored/partial client sent all-blank handles, no clear intent.
        social_media: { twitter: '', instagram: '' },
      })
    );
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('update_merchant_social_media', {
      p_clear: false,
      p_merchant_id: DEFAULT_MERCHANT_ID,
      p_settings: {},
      p_social_media: {
        twitter: '',
        instagram: '',
      },
    });
  });
  it('replaces with a full social object while preserving merge semantics', async () => {
    const response = await PATCH(
      createPatchRequest({
        social_media: {
          twitter: '@baci',
          facebook: 'fb.com/baci',
          instagram: ' ',
        },
      })
    );
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('update_merchant_social_media', {
      p_clear: false,
      p_merchant_id: DEFAULT_MERCHANT_ID,
      p_settings: {},
      p_social_media: {
        twitter: '@baci',
        facebook: 'fb.com/baci',
        instagram: '',
      },
    });
  });

  it('links the RPC to the verified actor and reports a mismatched receipt without values', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const req = createPatchRequest({ social_media: { twitter: '@private' } });
      req.headers.set('x-baci-social-client', 'android:799');
      req.headers.set('x-baci-social-request', 'spoof');
      const response = await PATCH(req);
      const requestId = response.headers.get('x-baci-social-request');
      expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
      expect(setHeader).toHaveBeenCalledWith(
        'x-baci-social-request',
        requestId
      );
      expect(setHeader).toHaveBeenCalledWith(
        'x-baci-social-client',
        'android:799'
      );
      expect(log).toHaveBeenCalledWith(
        'merchant.social.save',
        expect.objectContaining({
          requestId,
          actorId: 'user-1',
          merchantId: DEFAULT_MERCHANT_ID,
          outcome: 'receipt_mismatch',
          fields: ['twitter'],
        })
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain('@private');
    } finally {
      log.mockRestore();
    }
  });
  it('records reauthentication failures and drops arbitrary client labels', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'merchant_settings_reauthentication_required' },
      });
      const req = createPatchRequest({ clear_social_media: true });
      req.headers.set('x-baci-social-client', 'free-form');
      const response = await PATCH(req);
      expect(response.status).toBe(403);
      expect(response.headers.get('x-baci-social-request')).toBeTruthy();
      expect(log).toHaveBeenCalledWith(
        'merchant.social.save',
        expect.objectContaining({
          client: 'unknown',
          outcome: 'reauth_required',
          operation: 'clear',
        })
      );
    } finally {
      log.mockRestore();
    }
  });

  it('logs a matching merge without claiming a new write for a no-op', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      mockRpc.mockResolvedValueOnce({
        data: {
          id: DEFAULT_MERCHANT_ID,
          social_media: { twitter: '@sample', facebook: 'untouched' },
        },
        error: null,
      });
      const req = createPatchRequest({
        social_media: { twitter: '@sample', instagram: '' },
      });
      req.headers.set('x-baci-social-client', 'web');
      await PATCH(req);
      expect(log).toHaveBeenCalledWith(
        'merchant.social.save',
        expect.objectContaining({
          actorScope: 'owner',
          client: 'web',
          outcome: 'receipt_matched',
          operation: 'merge',
        })
      );
    } finally {
      log.mockRestore();
    }
  });
  it('matches a clear followed by a replacement in one save', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      mockRpc.mockResolvedValueOnce({
        data: { id: DEFAULT_MERCHANT_ID, social_media: { twitter: '@new' } },
        error: null,
      });
      await PATCH(
        createPatchRequest({
          clear_social_media: true,
          social_media: { twitter: '@new', facebook: ' ' },
        })
      );
      expect(log).toHaveBeenCalledWith(
        'merchant.social.save',
        expect.objectContaining({
          operation: 'clear',
          outcome: 'receipt_matched',
        })
      );
    } finally {
      log.mockRestore();
    }
  });
});
