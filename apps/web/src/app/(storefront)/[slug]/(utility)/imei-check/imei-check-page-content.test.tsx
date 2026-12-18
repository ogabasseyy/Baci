import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ImeiCheckPageContent } from './imei-check-page-content';

vi.mock('@/components/storefront/ogabassey/pages/imei-checker', () => ({
  OgabasseyImeiChecker: () => <div data-testid="imei-checker-island" />,
}));

vi.mock(
  '@/components/storefront/ogabassey/components/deferred-ad-unit',
  () => ({
    DeferredAdUnit: ({
      placementKey,
      slotInstance,
    }: {
      placementKey: string;
      slotInstance?: string;
    }) => (
      <div
        data-placement={placementKey}
        data-slot-instance={slotInstance}
        data-testid="imei-sponsored-break"
      />
    ),
  })
);

describe('ImeiCheckPageContent', () => {
  it('renders the sponsored break for the ogabassey tenant', () => {
    render(<ImeiCheckPageContent merchantSlug="ogabassey" omitHero />);

    expect(screen.getByTestId('imei-checker-island')).toBeInTheDocument();
    const ad = screen.getByTestId('imei-sponsored-break');
    expect(ad).toHaveAttribute('data-placement', 'BLOG_SIDEBAR');
    expect(ad).toHaveAttribute('data-slot-instance', 'imei-checker');
  });

  it('omits the sponsored break for third-party tenants', () => {
    render(<ImeiCheckPageContent merchantSlug="other-merchant" omitHero />);

    expect(screen.getByTestId('imei-checker-island')).toBeInTheDocument();
    expect(
      screen.queryByTestId('imei-sponsored-break')
    ).not.toBeInTheDocument();
  });
});
