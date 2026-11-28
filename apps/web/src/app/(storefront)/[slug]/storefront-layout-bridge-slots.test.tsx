import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockResolveStorefrontLayoutTenant = vi.fn();
const mockResolveBridgeChatwootConfig = vi.fn();
const mockResolveBridgeExperienceState = vi.fn();
const mockStorefrontBridgeHeadEffects = vi.fn<(props: unknown) => ReactElement>(
  () => <div data-testid="bridge-head-effects" />
);
const mockStorefrontOgabasseyHeaderBridge = vi.fn<
  (props: unknown) => ReactElement
>(() => <div data-testid="ogabassey-header-bridge" />);
const mockStorefrontShellBridgeSync = vi.fn<(props: unknown) => ReactElement>(
  () => <div data-testid="bridge-sync" />
);
const mockStorefrontShellUnpublishedSync = vi.fn<
  (props: unknown) => ReactElement
>(() => <div data-testid="unpublished-sync" />);
const mockLoadUnpublishedStorefront = vi.fn();

vi.mock('./storefront-layout-tenant', () => ({
  resolveStorefrontLayoutTenant: (...args: unknown[]) =>
    mockResolveStorefrontLayoutTenant(...args),
}));
vi.mock('./storefront-shell-bridge-chrome', () => ({
  resolveBridgeChatwootConfig: (...args: unknown[]) =>
    mockResolveBridgeChatwootConfig(...args),
  resolveBridgeExperienceState: (...args: unknown[]) =>
    mockResolveBridgeExperienceState(...args),
  StorefrontBridgeHeadEffects: (props: unknown) =>
    mockStorefrontBridgeHeadEffects(props),
  StorefrontOgabasseyHeaderBridge: (props: unknown) =>
    mockStorefrontOgabasseyHeaderBridge(props),
}));
vi.mock('./storefront-shell-bridge-sync', () => ({
  StorefrontShellBridgeSync: (props: unknown) =>
    mockStorefrontShellBridgeSync(props),
}));
vi.mock('./storefront-shell-unpublished-sync', () => ({
  StorefrontShellUnpublishedSync: (props: unknown) =>
    mockStorefrontShellUnpublishedSync(props),
}));
vi.mock('@/components/storefront/unpublished-storefront', () => ({
  loadUnpublishedStorefront: () => mockLoadUnpublishedStorefront(),
}));

import {
  StorefrontHeaderSlot,
  StorefrontLayoutDynamicBridge,
} from './storefront-layout-bridge-slots';

const readyMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Gadget Hub',
  business_type: 'electronics',
  slug: 'gadget-hub',
  template_id: 'ogabassey',
  is_published: true,
};

describe('storefront-layout-bridge-slots', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mockLoadUnpublishedStorefront.mockResolvedValue(
      ({ businessName }: { businessName: string }) => (
        <div>{businessName} unpublished</div>
      )
    );
  });

  it('returns null from StorefrontHeaderSlot for invalid, missing, or unpublished non-dev tenants', async () => {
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

  it('renders StorefrontOgabasseyHeaderBridge when published', async () => {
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

  it('renders unpublished gate, sync, and fallback when tenant is unpublished', async () => {
    mockResolveStorefrontLayoutTenant.mockResolvedValue({
      kind: 'unpublished',
      appearance: { mode: 'light', variant: 'default' },
      businessName: 'Draft Store',
    });

    const { container } = render(
      await StorefrontLayoutDynamicBridge({
        params: Promise.resolve({ slug: 'draft-store' }),
        resolveLayoutBase: vi.fn(),
      })
    );

    expect(
      container.querySelector('[data-storefront-unpublished-gate]')
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-storefront-unpublished-ssr-fallback]')
    ).toHaveTextContent('Draft Store unpublished');
    expect(mockStorefrontShellUnpublishedSync).toHaveBeenCalledWith({
      appearance: { mode: 'light', variant: 'default' },
    });
  });

  it('publishes ready bridge state, experience state, chatwoot config, and head effects', async () => {
    const shellSnapshot = {
      merchant: readyMerchant,
      routingMode: 'domain' as const,
      basePath: '',
      navigationCategories: [],
    };
    const chatwootConfig = { websiteToken: 'tok-1', storeSlug: 'gadget-hub' };
    const experienceState = { status: 'ready' as const, routes: [] };
    mockResolveStorefrontLayoutTenant.mockResolvedValue({
      kind: 'ready',
      appearance: { mode: 'system', variant: 'ogabassey' },
      shellSnapshot,
    });
    mockResolveBridgeExperienceState.mockResolvedValue(experienceState);
    mockResolveBridgeChatwootConfig.mockReturnValue(chatwootConfig);

    render(
      await StorefrontLayoutDynamicBridge({
        params: Promise.resolve({ slug: 'gadgethub.com' }),
        resolveLayoutBase: vi.fn(),
      })
    );

    expect(mockStorefrontShellBridgeSync).toHaveBeenCalledWith({
      appearance: { mode: 'system', variant: 'ogabassey' },
      chatwootConfig,
      experienceState,
      shellSnapshot,
    });
    expect(mockStorefrontBridgeHeadEffects).toHaveBeenCalledWith({
      shellSnapshot,
    });
  });
});
