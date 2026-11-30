import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetExperienceStorefrontRuntime = vi.fn();
const mockLoadPublishedExperience = vi.fn();

vi.mock('@/lib/experience/storefront-runtime', () => ({
  getExperienceStorefrontRuntime: () => mockGetExperienceStorefrontRuntime(),
}));
vi.mock('@/lib/experience/published-manifest', () => ({
  loadPublishedExperience: (...args: unknown[]) =>
    mockLoadPublishedExperience(...args),
}));

import { resolveBridgeExperienceState } from './resolve-bridge-experience-state';

const merchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Acme Store',
  business_type: 'electronics',
  slug: 'acme',
  template_id: 'ogabassey',
  is_published: true,
};

describe('resolveBridgeExperienceState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns none when runtime disabled or manifest missing, ready when loaded, and unavailable on error', async () => {
    mockGetExperienceStorefrontRuntime.mockReturnValue(null);
    expect(await resolveBridgeExperienceState(merchant)).toEqual({
      status: 'none',
    });

    mockGetExperienceStorefrontRuntime.mockReturnValue({});
    mockLoadPublishedExperience.mockResolvedValue({
      routes: [{ path: '/', view: 'home' }],
    });
    expect(await resolveBridgeExperienceState(merchant)).toEqual({
      status: 'ready',
      routes: [{ path: '/', view: 'home' }],
    });

    mockLoadPublishedExperience.mockResolvedValue(null);
    expect(await resolveBridgeExperienceState(merchant)).toEqual({
      status: 'none',
    });

    mockLoadPublishedExperience.mockRejectedValue(new Error('network error'));
    expect(await resolveBridgeExperienceState(merchant)).toEqual({
      status: 'unavailable',
    });
  });
});
