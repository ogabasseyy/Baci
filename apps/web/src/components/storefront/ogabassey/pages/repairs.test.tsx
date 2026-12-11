import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OgabasseyV2Repairs } from './repairs';
import { repairsPageStyles } from './repairs-page-styles';

vi.mock('next/link', () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => (
    <a {...props}>{children}</a>
  ),
}));

vi.mock('@/lib/routes', () => ({
  asRoute: (path: string) => path,
}));

const mockRepairDevicePicker = vi.fn();

vi.mock('@/components/storefront/repairs/RepairDevicePicker', () => ({
  RepairDevicePicker: (props: Record<string, unknown>) => {
    mockRepairDevicePicker(props);
    return <div data-testid="device-picker" />;
  },
}));

describe('OgabasseyV2Repairs', () => {
  it('places device selection before repair benefits', () => {
    render(<OgabasseyV2Repairs basePath="" groups={[]} />);
    const selection = screen.getByRole('heading', { name: 'Select Your Device' });
    const benefit = screen.getByRole('heading', { name: 'Extend Lifespan' });
    expect(selection.compareDocumentPosition(benefit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers actionable assessments without invented prices or repair guarantees', () => {
    render(<OgabasseyV2Repairs basePath="" />);
    expect(screen.queryByText(/From ₦/)).not.toBeInTheDocument();
    expect(screen.queryByText(/2-3 years/)).not.toBeInTheDocument();
    expect(screen.queryByText(/keeping yours is safe/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /discuss .* repair/i })).toHaveLength(4);
  });

  it('links repair and swap actions at the custom-domain root', () => {
    render(<OgabasseyV2Repairs basePath="" />);

    expect(
      screen.getByRole('link', { name: /book a repair/i })
    ).toHaveAttribute('href', '/repair');
    expect(
      screen.getByRole('link', { name: /trade-in instead/i })
    ).toHaveAttribute('href', '/swap');
  });

  it('keeps path-based storefront links under the merchant slug', () => {
    render(<OgabasseyV2Repairs basePath="/ogabassey" />);

    expect(
      screen.getByRole('link', { name: /book a repair/i })
    ).toHaveAttribute('href', '/ogabassey/repair');
    expect(
      screen.getByRole('link', { name: /trade-in instead/i })
    ).toHaveAttribute('href', '/ogabassey/swap');
    expect(screen.getByRole('link', { name: /contact the store/i })).toHaveAttribute(
      'href',
      '/ogabassey/contact'
    );
  });

  it('normalizes fallback and trailing-slash storefront paths', () => {
    const { rerender } = render(<OgabasseyV2Repairs storeSlug="ogabassey" />);

    expect(
      screen.getByRole('link', { name: /book a repair/i })
    ).toHaveAttribute('href', '/ogabassey/repair');
    expect(
      screen.getByRole('link', { name: /trade-in instead/i })
    ).toHaveAttribute('href', '/ogabassey/swap');

    rerender(<OgabasseyV2Repairs basePath="/ogabassey/" />);

    expect(
      screen.getByRole('link', { name: /book a repair/i })
    ).toHaveAttribute('href', '/ogabassey/repair');
    expect(
      screen.getByRole('link', { name: /trade-in instead/i })
    ).toHaveAttribute('href', '/ogabassey/swap');
  });

  it('renders the repair lab content and the static fallback services when no catalogue groups are provided', () => {
    render(<OgabasseyV2Repairs />);

    expect(
      screen.getByRole('heading', { name: /repair lab/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/don't ditch it/i)).toBeInTheDocument();
    expect(screen.getByText('Screen Renewal')).toBeInTheDocument();
    expect(screen.getByText('Battery Boost')).toBeInTheDocument();
    expect(screen.queryByTestId('device-picker')).not.toBeInTheDocument();
  });

  it('does not reset window scroll when streamed repairs content mounts', () => {
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo;

    render(<OgabasseyV2Repairs omitHero />);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('renders the catalogue-driven device picker instead of the static services when groups are provided', () => {
    const groups = [
      {
        brand: 'Apple',
        devices: [
          {
            id: 'd1',
            brand: 'Apple',
            model: 'iPhone 13',
            slug: 'apple-iphone-13',
            deviceType: 'Smartphone' as const,
            imageUrl: null,
            productId: null,
          },
        ],
      },
    ];

    render(<OgabasseyV2Repairs basePath="/ogabassey" groups={groups} />);

    expect(screen.getByTestId('device-picker')).toBeInTheDocument();
    expect(screen.queryByText('Screen Renewal')).not.toBeInTheDocument();
    expect(mockRepairDevicePicker).toHaveBeenCalledWith(
      expect.objectContaining({
        basePath: '/ogabassey',
        groups,
        notListedHref: '/ogabassey/repair',
      })
    );
  });

  it('omits the branded lab hero when omitHero is set', () => {
    const { container } = render(<OgabasseyV2Repairs omitHero />);

    expect(
      screen.queryByRole('heading', { name: /repair lab/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/don't ditch it/i)).not.toBeInTheDocument();
    expect(screen.getByText('Screen Renewal')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('pt-0');
    expect(container.firstElementChild).not.toHaveClass('pt-4');
  });

  it('renders the device picker (with its own empty state) when groups is an empty array', () => {
    render(<OgabasseyV2Repairs basePath="/ogabassey" groups={[]} />);

    expect(screen.getByTestId('device-picker')).toBeInTheDocument();
    expect(screen.queryByText('Screen Renewal')).not.toBeInTheDocument();
  });

  it('derives repair accents, warm surface, and wizard theme primary from storefront tokens', () => {
    expect(repairsPageStyles).toContain(
      '--repair-surface: var(--store-surface, var(--store-background, var(--store-surface-paper-default, #faf8f5)))'
    );
    expect(repairsPageStyles).toContain(
      '--repair-ink: var(--store-background-text, var(--store-surface-ink-default, #231f1c))'
    );
    expect(repairsPageStyles).toContain(
      '--repair-border: var(--store-border, color-mix(in srgb, var(--repair-ink) 15%, var(--repair-surface)))'
    );
    expect(repairsPageStyles).toContain(
      '--repair-accent: color-mix(in srgb, var(--store-accent, var(--store-primary, var(--store-swap-primary-default, #c82b30))) 76%, var(--repair-ink))'
    );
    expect(repairsPageStyles).toContain(
      '--theme-primary: var(--store-primary, var(--repair-accent));'
    );
    expect(repairsPageStyles).not.toContain('#a27347');
    expect(repairsPageStyles).not.toContain('light-dark(');
  });
});
