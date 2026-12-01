import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  resolveFeatureSettingsAccess: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));
vi.mock('@/app/api/merchant/features/resolve-feature-settings-access', () => ({
  resolveFeatureSettingsAccess: mocks.resolveFeatureSettingsAccess,
}));

import { GET } from './route';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const PARENT_CAT = '00000000-0000-4000-8000-000000000010';
const CHILD_CAT = '00000000-0000-4000-8000-000000000011';

describe('/api/merchant/pay-on-delivery/selectors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveFeatureSettingsAccess.mockResolvedValue({
      access: { merchantId: MERCHANT_ID },
      error: null,
    });
  });

  it('returns categories with parent hierarchy labels', async () => {
    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            neq: () => ({
              order: async () => ({
                data: [
                  {
                    id: PARENT_CAT,
                    name: 'Accessories',
                    parent_id: null,
                    is_active: true,
                  },
                  {
                    id: CHILD_CAT,
                    name: 'Chargers',
                    parent_id: PARENT_CAT,
                    is_active: true,
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      })),
    };
    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase,
    });

    const res = await GET(
      new NextRequest(
        'http://localhost/api/merchant/pay-on-delivery/selectors?targetType=category&search=charg'
      )
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.items).toEqual([
      {
        id: CHILD_CAT,
        label: 'Chargers',
        subtitle: 'Accessories → Chargers (includes subcategories)',
        isActive: true,
      },
    ]);
  });
});
