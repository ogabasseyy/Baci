import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockStorefrontOgabasseyHeaderBridge = vi.fn<
  (props: unknown) => ReactElement
>(() => <div data-testid="ogabassey-header-bridge" />);

vi.mock('./storefront-ogabassey-header-bridge', () => ({
  StorefrontOgabasseyHeaderBridge: (props: unknown) =>
    mockStorefrontOgabasseyHeaderBridge(props),
}));

import { StorefrontHeaderSlot } from './storefront-header-slot';

const readyMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Gadget Hub',
  business_type: 'electronics',
  slug: 'gadget-hub',
  template_id: 'ogabassey',
  is_published: true,
};

describe('StorefrontHeaderSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it('returns null for invalid, missing, or unpublished non-development tenants', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    expect(
      await StorefrontHeaderSlot({
        resolveLayoutBase: async () => ({
          valid: false,
          slug: 'bad',
          shellSnapshotBase: null,
        }),
      })
    ).toBeNull();

    expect(
      await StorefrontHeaderSlot({
        resolveLayoutBase: async () => ({
          valid: true,
          slug: 'missing',
          shellSnapshotBase: null,
        }),
      })
    ).toBeNull();

    expect(
      await StorefrontHeaderSlot({
        resolveLayoutBase: async () => ({
          valid: true,
          slug: 'draft',
          shellSnapshotBase: {
            merchant: { ...readyMerchant, is_published: false },
            routingMode: 'path',
            basePath: '/draft',
          },
        }),
      })
    ).toBeNull();
  });

  it('renders StorefrontOgabasseyHeaderBridge for published stores', async () => {
    const ui = await StorefrontHeaderSlot({
      resolveLayoutBase: async () => ({
        valid: true,
        slug: 'gadget-hub',
        shellSnapshotBase: {
          merchant: readyMerchant,
          routingMode: 'path',
          basePath: '/gadget-hub',
        },
      }),
    });

    render(ui);
    expect(screen.getByTestId('ogabassey-header-bridge')).toBeInTheDocument();
    expect(mockStorefrontOgabasseyHeaderBridge).toHaveBeenCalledWith({
      merchant: readyMerchant,
      routingMode: 'path',
    });
  });
});
