import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameState = vi.hoisted(() => ({
  dynamicLoads: [] as string[],
  pending: null as Promise<never> | null,
  value: '/acme',
}));

vi.mock('next/dynamic', async () => {
  const { createLazyDynamicMock } = await import(
    '@/components/storefront/lazy-dynamic-mock.test-support'
  );
  return createLazyDynamicMock((source) =>
    pathnameState.dynamicLoads.push(source)
  );
});

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => {
    if (pathnameState.pending) {
      throw pathnameState.pending;
    }
    return pathnameState.value;
  },
}));
vi.mock('@/components/storefront/experience/ExperienceShellRuntime', () => ({
  ExperienceShellRuntime: ({ merchantSlug }: { merchantSlug: string }) => (
    <div data-merchant-slug={merchantSlug} data-testid="experience-shell" />
  ),
}));
vi.mock('@/components/storefront/experience/ExperienceUnavailable', () => ({
  ExperienceUnavailable: ({ checkoutPath }: { checkoutPath: string }) => (
    <div data-testid="experience-unavailable">{checkoutPath}</div>
  ),
}));

import { StorefrontNativeChromeSlot } from './storefront-native-chrome-slot';
import { StorefrontRouteChromeBody } from './storefront-route-chrome-body';
import type { StorefrontShellBridgeState } from './storefront-shell-bridge-context';

const baseMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Acme Store',
  business_type: 'electronics',
  slug: 'acme',
  template_id: 'ogabassey',
  is_published: true,
};

function makeReadyBridge(
  experienceState: Extract<
    StorefrontShellBridgeState,
    { kind: 'ready' }
  >['experienceState'],
  routingMode: 'path' | 'domain' = 'path'
): Extract<StorefrontShellBridgeState, { kind: 'ready' }> {
  return {
    kind: 'ready',
    appearance: { mode: 'light', variant: 'ogabassey' },
    chatwootConfig: null,
    experienceState,
    shellSnapshot: {
      merchant: baseMerchant,
      routingMode,
      basePath: routingMode === 'domain' ? '' : '/acme',
      navigationCategories: [],
    },
  };
}

describe('StorefrontRouteChromeBody', () => {
  beforeEach(() => {
    pathnameState.dynamicLoads.length = 0;
    pathnameState.pending = null;
    pathnameState.value = '/acme';
  });

  it('does not load ExperienceShell or ExperienceUnavailable when experience runtime is disabled', async () => {
    const readyBridge = makeReadyBridge({ status: 'none' });

    render(
      <StorefrontRouteChromeBody
        bridgeState={readyBridge}
        dynamicSlot={null}
        experienceRuntimeEnabled={false}
        headerSlot={<div>Header</div>}
        shellSnapshot={readyBridge.shellSnapshot}
      >
        <div>Native storefront route</div>
      </StorefrontRouteChromeBody>
    );

    expect(screen.getByText('Native storefront route')).toBeInTheDocument();
    expect(screen.queryByTestId('experience-shell')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('experience-unavailable')
    ).not.toBeInTheDocument();
    expect(pathnameState.dynamicLoads).toEqual([]);
  });

  it('hides native chrome on Experience-owned routes and shows ExperienceUnavailable except on checkout', async () => {
    pathnameState.value = '/acme/products/phone';
    const ownedBridge = makeReadyBridge({
      status: 'ready',
      routes: [{ path: '/products/[handle]', view: 'product' }],
    });

    const { rerender } = render(
      <StorefrontRouteChromeBody
        bridgeState={ownedBridge}
        dynamicSlot={<div data-testid="dynamic-slot" />}
        experienceRuntimeEnabled
        headerSlot={<div>Header</div>}
        shellSnapshot={ownedBridge.shellSnapshot}
      >
        <StorefrontNativeChromeSlot>
          <div data-testid="native-footer">Footer</div>
        </StorefrontNativeChromeSlot>
        <div>Route child</div>
      </StorefrontRouteChromeBody>
    );

    // Static route child is rendered immediately before ExperienceShell loads.
    expect(screen.getByText('Route child')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('experience-shell')).toHaveAttribute(
        'data-merchant-slug',
        'acme'
      );
    });
    await waitFor(() => {
      expect(screen.queryByText('Header')).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId('native-footer')).not.toBeInTheDocument();
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(screen.getByText('Route child')).toBeInTheDocument();

    const unavailableBridge = makeReadyBridge(
      { status: 'unavailable' },
      'domain'
    );
    pathnameState.value = '/shop';
    rerender(
      <StorefrontRouteChromeBody
        bridgeState={unavailableBridge}
        dynamicSlot={null}
        experienceRuntimeEnabled={false}
        headerSlot={<div>Header</div>}
        shellSnapshot={unavailableBridge.shellSnapshot}
      >
        <div>Checkout route</div>
      </StorefrontRouteChromeBody>
    );

    await waitFor(() => {
      expect(screen.getByTestId('experience-unavailable')).toHaveTextContent(
        '/checkout'
      );
    });
    expect(screen.queryByText('Checkout route')).not.toBeInTheDocument();

    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    pathnameState.value = '/checkout';
    rerender(
      <StorefrontRouteChromeBody
        bridgeState={unavailableBridge}
        dynamicSlot={null}
        experienceRuntimeEnabled={false}
        headerSlot={<div>Header</div>}
        shellSnapshot={unavailableBridge.shellSnapshot}
      >
        <div>Checkout route</div>
      </StorefrontRouteChromeBody>
    );

    try {
      expect(scroll).toHaveBeenCalledExactlyOnceWith({
        top: 0,
        behavior: 'instant',
      });
    } finally {
      scroll.mockRestore();
    }
    await waitFor(() => {
      expect(screen.getByText('Checkout route')).toBeInTheDocument();
    });
    expect(
      screen.queryByTestId('experience-unavailable')
    ).not.toBeInTheDocument();
  });

  it('marks header navigation hidden on /track-order routes and preserves children when pathname suspends', async () => {
    pathnameState.value = '/acme/track-order';
    const readyBridge = makeReadyBridge({ status: 'none' });

    const { container, rerender } = render(
      <StorefrontRouteChromeBody
        bridgeState={readyBridge}
        dynamicSlot={null}
        experienceRuntimeEnabled={false}
        headerSlot={<div>Header</div>}
        shellSnapshot={readyBridge.shellSnapshot}
      >
        <div>Track order route</div>
      </StorefrontRouteChromeBody>
    );

    await waitFor(() => {
      expect(
        container.querySelector('.storefront-header-slot')
      ).toHaveAttribute('data-hide-navigation', 'true');
    });
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');

    pathnameState.pending = new Promise<never>(() => undefined);
    rerender(
      <StorefrontRouteChromeBody
        bridgeState={null}
        dynamicSlot={null}
        experienceRuntimeEnabled={false}
        headerSlot={<div>Header</div>}
        shellSnapshot={null}
      >
        <div>Static fallback child</div>
      </StorefrontRouteChromeBody>
    );

    expect(screen.getByText('Static fallback child')).toBeInTheDocument();
  });
});
