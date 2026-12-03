import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockResolveStorefrontLayoutTenant = vi.fn();
const mockResolveBridgeChatwootConfig = vi.fn();
const mockResolveBridgeExperienceState = vi.fn();
const mockStorefrontBridgeHeadEffects = vi.fn<(props: unknown) => ReactElement>(
  () => <div data-testid="bridge-head-effects" />
);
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
vi.mock('./resolve-bridge-chatwoot-config', () => ({
  resolveBridgeChatwootConfig: (...args: unknown[]) =>
    mockResolveBridgeChatwootConfig(...args),
}));
vi.mock('./resolve-bridge-experience-state', () => ({
  resolveBridgeExperienceState: (...args: unknown[]) =>
    mockResolveBridgeExperienceState(...args),
}));
vi.mock('./storefront-bridge-head-effects', () => ({
  StorefrontBridgeHeadEffects: (props: unknown) =>
    mockStorefrontBridgeHeadEffects(props),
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

import { StorefrontLayoutDynamicBridge } from './storefront-layout-dynamic-bridge';

const readyMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Gadget Hub',
  business_type: 'electronics',
  slug: 'gadget-hub',
  template_id: 'ogabassey',
  is_published: true,
};

describe('StorefrontLayoutDynamicBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadUnpublishedStorefront.mockResolvedValue(
      ({ businessName }: { businessName: string }) => (
        <div>{businessName} unpublished</div>
      )
    );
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
    const chatwootConfig = {
      platformOrigin: 'https://chat.usebaci.com',
      storefrontOrigin: 'https://gadgethub.com',
      websiteToken: 'tok-1',
      storeSlug: 'gadget-hub',
    };
    const experienceState = { status: 'ready' as const, routes: [] };
    mockResolveStorefrontLayoutTenant.mockResolvedValue({
      kind: 'ready',
      appearance: { mode: 'system', variant: 'ogabassey' },
      isCanonicalHome: false,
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
      deferPixelsUntilLcp: false,
      shellSnapshot,
    });
  });
});
