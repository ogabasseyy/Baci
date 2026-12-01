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

import PlatformVerticalLandingPage, {
  generateMetadata,
  generateStaticParams,
} from './page';

describe('PlatformVerticalLandingPage', () => {
  beforeEach(() => {
    mockNotFound.mockClear();
  });

  it('exposes static params for all 5 target verticals', () => {
    expect(generateStaticParams().map((p) => p.vertical)).toEqual([
      'fashion',
      'electronics',
      'skincare',
      'food',
      'hair',
    ]);
  });

  it('builds canonical metadata for a valid vertical', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ vertical: 'fashion' }),
    });
    expect(metadata.title).toContain('Fashion');
    expect(metadata.alternates?.canonical).toBe(
      'https://usebaci.com/for/fashion'
    );
  });

  it('renders the vertical landing page with store preview CTAs and FAQs', async () => {
    render(
      await PlatformVerticalLandingPage({
        params: Promise.resolve({ vertical: 'fashion' }),
      })
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /fashion shoppers/i })
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /preview your store free/i })
    ).toHaveLength(2);
    expect(
      screen.getByRole('link', { name: /baci vs bumpa/i })
    ).toHaveAttribute('href', '/compare/bumpa');
  });

  it('calls notFound for an unknown vertical slug', async () => {
    await expect(
      PlatformVerticalLandingPage({
        params: Promise.resolve({ vertical: 'unknown-vertical' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledOnce();
  });
});
