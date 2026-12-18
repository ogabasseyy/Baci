import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockChromeRuntime = vi.fn(
  ({ basePath, section }: { basePath: string; section: string }) => (
    <div data-base-path={basePath} data-testid={`chrome-${section}`} />
  )
);

vi.mock('@/components/storefront/ogabassey/storefront-chrome-runtime', () => ({
  StorefrontChromeRuntime: (props: { basePath: string; section: string }) =>
    mockChromeRuntime(props),
}));
vi.mock(
  '@/components/storefront/ogabassey/storefront-header-critical-style',
  () => ({
    OgabasseyHeaderCriticalStyle: () => <style data-testid="header-style" />,
  })
);
vi.mock('@/components/storefront/ogabassey/storefront-layout-utils', () => ({
  getOgabasseyBasePath: (slug?: string, mode?: string) =>
    mode === 'domain' ? '' : `/${slug ?? ''}`,
}));

import { StorefrontOgabasseyHeaderBridge } from './storefront-ogabassey-header-bridge';

const ogabasseyMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Acme Store',
  business_type: 'electronics',
  slug: 'acme',
  template_id: 'ogabassey',
  is_published: true,
};

describe('StorefrontOgabasseyHeaderBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders critical header style and runtime only for the ogabassey template', () => {
    const { container, rerender } = render(
      <StorefrontOgabasseyHeaderBridge
        merchant={{ ...ogabasseyMerchant, template_id: 'modern' }}
        routingMode="path"
      />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <StorefrontOgabasseyHeaderBridge
        merchant={ogabasseyMerchant}
        routingMode="domain"
      />
    );
    expect(screen.getByTestId('header-style')).toBeInTheDocument();
    expect(screen.getByTestId('chrome-header')).toHaveAttribute(
      'data-base-path',
      ''
    );
    expect(mockChromeRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        basePath: '',
        merchant: ogabasseyMerchant,
        section: 'header',
      })
    );
  });
});
