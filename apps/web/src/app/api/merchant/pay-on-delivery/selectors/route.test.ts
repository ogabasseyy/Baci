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

  it('filters active categories in DB and resolves parent hierarchy labels', async () => {
    const ilikeMock = vi.fn(async () => ({
      data: [
        {
          id: CHILD_CAT,
          name: 'Chargers',
          parent_id: PARENT_CAT,
          is_active: true,
        },
      ],
      error: null,
    }));
    const limitMock = vi.fn(() => ({ ilike: ilikeMock }));
    const inMock = vi.fn(async () => ({
      data: [{ id: PARENT_CAT, name: 'Accessories' }],
      error: null,
    }));

    let categoryCalls = 0;
    const supabase = {
      from: vi.fn(() => {
        categoryCalls += 1;
        if (categoryCalls === 1) {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: limitMock,
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              in: inMock,
            }),
          }),
        };
      }),
    };
    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase,
    });

    const res = await GET(
      new NextRequest(
        'http://localhost/api/merchant/pay-on-delivery/selectors?targetType=category&search=charg&limit=10'
      )
    );
    expect(res.status).toBe(200);
    expect(limitMock).toHaveBeenCalledWith(10);
    expect(ilikeMock).toHaveBeenCalledWith('name', '%charg%');
    expect(inMock).toHaveBeenCalledWith('id', [PARENT_CAT]);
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
