import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/components/app-body', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/platform/header', () => ({
  PlatformHeader: () => <header>Header</header>,
}));

vi.mock('@/components/platform/footer', () => ({
  PlatformFooter: () => <footer>Footer</footer>,
}));

vi.mock('@/components/seo/json-ld', () => ({
  JsonLd: () => null,
}));

import PlatformComparisonLandingPage, {
  generateMetadata,
  generateStaticParams,
} from './page';

describe('PlatformComparisonLandingPage', () => {
  beforeEach(() => {
    mockNotFound.mockClear();
  });

  it('exposes static params for all 5 competitor comparison pages', () => {
    expect(generateStaticParams().map((p) => p.competitor)).toEqual([
      'bumpa',
      'shopify',
      'selar',
      'paystack-storefront',
      'woocommerce',
    ]);
  });

  it('builds canonical metadata for a valid competitor', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ competitor: 'bumpa' }),
    });
    expect(metadata.title).toContain('Bumpa');
    expect(metadata.alternates?.canonical).toBe(
      'https://usebaci.com/compare/bumpa'
    );
  });

  it('renders comparison table, verdict, CTA, and cross-links', async () => {
    render(
      await PlatformComparisonLandingPage({
        params: Promise.resolve({ competitor: 'bumpa' }),
      })
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /baci vs bumpa/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /try baci free/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /baci vs shopify/i })
    ).toHaveAttribute('href', '/compare/shopify');
  });

  it('calls notFound for an unknown competitor slug', async () => {
    await expect(
      PlatformComparisonLandingPage({
        params: Promise.resolve({ competitor: 'nonexistent' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledOnce();
  });
});
