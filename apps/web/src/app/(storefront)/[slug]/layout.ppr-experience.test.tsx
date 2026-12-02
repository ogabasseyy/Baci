import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ExperienceStorefrontRuntime,
  installExperienceStorefrontRuntime,
} from '@/lib/experience/storefront-runtime';

const experienceMocks = vi.hoisted(() => ({
  loadPublishedExperience: vi.fn(),
  mockActivate: vi.fn(),
  mockExperienceShell: vi.fn(),
  mockGetStorefrontShellSnapshot: vi.fn(),
  mockGetStorefrontShellSnapshotBase: vi.fn(),
  pathname: '/',
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/dynamic', async () => {
  const { createLazyDynamicMock } = await import(
    '@/components/storefront/lazy-dynamic-mock.test-support'
  );
  return createLazyDynamicMock();
});

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  usePathname: () => experienceMocks.pathname,
  useRouter: () => ({
    push: experienceMocks.push,
    refresh: experienceMocks.refresh,
  }),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(() => Promise.resolve(new Headers())),
}));

vi.mock('./storefront-shell-snapshot', () => ({
  getStorefrontShellSnapshotBase:
    experienceMocks.mockGetStorefrontShellSnapshotBase,
  getStorefrontShellSnapshot: experienceMocks.mockGetStorefrontShellSnapshot,
}));

vi.mock('@/lib/experience/published-manifest', () => ({
  loadPublishedExperience: (...args: unknown[]) =>
    experienceMocks.loadPublishedExperience(...args),
}));

vi.mock('@/components/storefront/experience/ExperienceShell', () => ({
  ExperienceShell: ({
    children,
    merchantSlug,
  }: {
    children: ReactNode;
    merchantSlug: string;
  }) => {
    experienceMocks.mockExperienceShell(merchantSlug);
    return (
      <div data-testid="experience-shell" data-merchant-slug={merchantSlug}>
        {children}
      </div>
    );
  },
}));

vi.mock(
  '@/components/storefront/ogabassey/storefront-layout-providers',
  () => ({
    OgabasseyLayoutProviders: ({ children }: { children: ReactNode }) =>
      children,
  })
);

vi.mock('@/components/storefront/ogabassey/storefront-chrome-runtime', () => ({
  StorefrontChromeRuntime: ({ section }: { section: string }) => (
    <div data-testid={`chrome-runtime-${section}`} />
  ),
}));

vi.mock(
  '@/components/storefront/ogabassey/storefront-header-critical-style',
  () => ({
    OgabasseyHeaderCriticalStyle: () => null,
  })
);

vi.mock(
  '@/components/storefront/ogabassey/storefront-speculation-rules',
  () => ({
    StorefrontSpeculationRules: () => null,
  })
);

vi.mock('@/components/analytics/deferred-google-store-widget', () => ({
  DeferredGoogleStoreWidget: () => null,
}));

vi.mock('@/components/storefront/chatwoot-widget', () => ({
  ChatwootWidget: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('@/components/storefront/cookie-consent', () => ({
  CookieConsent: () => null,
}));

vi.mock('@/components/storefront/deferred-page-view-tracker', () => ({
  DeferredPageViewTracker: () => null,
}));

vi.mock('@/components/storefront/webmcp-storefront-tools', () => ({
  WebMcpStorefrontTools: () => null,
}));

vi.mock('@/hooks/cart/storefront-cart-provider', () => ({
  StorefrontCartProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('@/hooks/merchant/storefront-merchant-provider', () => ({
  StorefrontMerchantProvider: ({ children }: { children: ReactNode }) =>
    children,
}));

vi.mock('@/components/storefront/storefront-theme-provider', () => ({
  StorefrontThemeProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: vi.fn(),
}));

vi.mock('@/lib/cached-categories', () => ({
  getStorefrontNavigationCategories: vi.fn(() => Promise.resolve([])),
}));

const { default: StorefrontLayout } = await import('./layout');

const domainSnapshotBase = {
  merchant: {
    id: 'merchant-1',
    user_id: '',
    business_name: 'Ogabassey',
    business_type: 'electronics',
    slug: 'ogabassey',
    custom_domain: 'ogabassey.com',
    template_id: 'ogabassey',
    is_published: true,
  },
  routingMode: 'domain' as const,
  basePath: '',
};

const domainSnapshot = {
  ...domainSnapshotBase,
  navigationCategories: [{ name: 'Phones', slug: 'phones' }],
};

describe('storefront layout experience runtime bridge', () => {
  beforeEach(() => {
    experienceMocks.pathname = '/';
    experienceMocks.loadPublishedExperience.mockReset();
    experienceMocks.mockActivate.mockReset();
    experienceMocks.mockExperienceShell.mockClear();
    experienceMocks.mockGetStorefrontShellSnapshotBase.mockReset();
    experienceMocks.mockGetStorefrontShellSnapshot.mockReset();
    experienceMocks.mockGetStorefrontShellSnapshotBase.mockResolvedValue(
      domainSnapshotBase
    );
    experienceMocks.mockGetStorefrontShellSnapshot.mockResolvedValue(
      domainSnapshot
    );
  });

  it('mounts ExperienceShell immediately when experience runtime is installed and hides native chrome only on owned routes', async () => {
    const cleanup = installExperienceStorefrontRuntime({
      loadPublishedManifest: vi.fn(),
      resolveBoundary: vi.fn(),
      catalog: vi.fn(),
      state: vi.fn(),
    } satisfies ExperienceStorefrontRuntime);

    try {
      experienceMocks.loadPublishedExperience.mockResolvedValue({
        routes: [{ path: '/', view: 'home' }],
      });

      const ui = StorefrontLayout({
        params: Promise.resolve({ slug: 'ogabassey.com' }),
        children: <main>Experience fallback hero</main>,
      });

      let container: HTMLElement | undefined;
      let unmount: () => void = () => undefined;
      await act(async () => {
        ({ container, unmount } = render(ui));
        await Promise.resolve();
      });

      expect(screen.getByTestId('experience-shell')).toBeInTheDocument();

      await waitFor(() => {
        expect(screen.getByTestId('experience-shell')).toHaveAttribute(
          'data-merchant-slug',
          'ogabassey'
        );
      });

      expect(
        screen.queryByTestId('chrome-runtime-header')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('chrome-runtime-footer')
      ).not.toBeInTheDocument();
      expect(
        container?.querySelector('.ogabassey-storefront-shell')
      ).toBeNull();
      expect(screen.getByText('Experience fallback hero')).toBeInTheDocument();

      unmount();
    } finally {
      cleanup();
    }
  });

  it('renders ExperienceUnavailable outside checkout when published manifest loading fails', async () => {
    const cleanup = installExperienceStorefrontRuntime({
      loadPublishedManifest: vi.fn(),
      resolveBoundary: vi.fn(),
      catalog: vi.fn(),
      state: vi.fn(),
    } satisfies ExperienceStorefrontRuntime);

    try {
      experienceMocks.loadPublishedExperience.mockRejectedValue(
        new Error('PUBLIC_UNAVAILABLE')
      );

      const ui = StorefrontLayout({
        params: Promise.resolve({ slug: 'ogabassey.com' }),
        children: <main>Native page</main>,
      });

      let unmount: () => void = () => undefined;
      await act(async () => {
        ({ unmount } = render(ui));
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Storefront temporarily unavailable'
        );
      });
      expect(screen.queryByText('Native page')).not.toBeInTheDocument();

      unmount();
    } finally {
      cleanup();
    }
  });
});
