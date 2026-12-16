import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Must be hoisted before the component import
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: vi.fn(() => ({ basePath: '/test-store' })),
}));

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // biome-ignore lint/performance/noImgElement: mock only
    <img src={src} alt={alt} />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch,
  }: {
    href: string;
    children: React.ReactNode;
    prefetch?: boolean;
  }) => (
    <a href={href} data-prefetch={prefetch}>
      {children}
    </a>
  ),
}));

// SafeHtml renders sanitized HTML into a div — keep it lightweight for tests
vi.mock('@/components/ui/safe-html', () => ({
  SafeHtml: ({ html, className }: { html: string; className?: string }) => (
    <div className={className} data-testid="safe-html">
      {html}
    </div>
  ),
}));

import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { OgabasseyV2AboutUs } from './about-us';

describe('OgabasseyV2AboutUs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.scrollTo = vi.fn();
  });

  it('leaves scroll restoration to the storefront on mount', () => {
    render(<OgabasseyV2AboutUs />);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  describe('with full merchant data', () => {
    const merchant = {
      business_name: 'TechHub Africa',
      business_address: 'Abuja, Nigeria',
      about_page: {
        headline: 'Empowering the Continent',
        story: '<p>We started in 2019 with a mission to make gadgets affordable.</p>',
        image_url: 'https://example.com/team.jpg',
      },
    };

    it('renders the page heading', () => {
      // Arrange + Act
      render(<OgabasseyV2AboutUs merchant={merchant} />);

      // Assert
      expect(
        screen.getByRole('heading', { level: 1 }),
      ).toHaveTextContent('Empowering the Continent');
    });

    it('renders story text via SafeHtml', () => {
      render(<OgabasseyV2AboutUs merchant={merchant} />);

      const safeHtmlNode = screen.getByTestId('safe-html');
      expect(safeHtmlNode).toBeInTheDocument();
      expect(safeHtmlNode).toHaveTextContent(
        'We started in 2019 with a mission to make gadgets affordable.',
      );
    });

    it('renders location from merchant business_address', () => {
      render(<OgabasseyV2AboutUs merchant={merchant} />);

      expect(screen.getByText('Abuja, Nigeria')).toBeInTheDocument();
    });

    it('links to the storefront without prefetching Home while reading About', () => {
      render(<OgabasseyV2AboutUs merchant={merchant} />);

      const ctaLink = screen.getByRole('link', { name: /start shopping/i });
      expect(ctaLink).toHaveAttribute('href', '/test-store');
      expect(ctaLink).toHaveAttribute('data-prefetch', 'false');
    });
  });

  it('renders published founder, team and gallery photos from merchant data', () => {
    render(
      <OgabasseyV2AboutUs
        merchant={{
          about_page: {
            founder_name: 'Store Founder',
            founder_image: '/founder.jpg',
            founder_bio: 'Opened the first store.',
            team: [
              { name: 'Team Member', role: 'Repair Lead', image: '/lead.jpg' },
              { name: 'Another Member', role: 'Support Lead' },
            ],
            gallery: ['/store.jpg'],
          },
        }}
      />,
    );

    expect(screen.getByRole('img', { name: 'Store Founder' })).toHaveAttribute(
      'src',
      '/founder.jpg',
    );
    expect(screen.getByText('Opened the first store.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Team Member' })).toHaveAttribute(
      'src',
      '/lead.jpg',
    );
    expect(screen.getByText('Repair Lead')).toBeInTheDocument();
    expect(screen.getByText('Support Lead')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Gallery photo 1' })).toHaveAttribute(
      'src',
      '/store.jpg',
    );
  });

  it('shows the office photos when Ogabassey has no configured headquarters photo', () => {
    render(<OgabasseyV2AboutUs merchant={{ slug: 'ogabassey' }} />);

    expect(screen.getByRole('img', { name: /ogabassey team in ikeja/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /inside the ogabassey ikeja office/i })).toBeInTheDocument();
    const story = screen.getByRole('region', { name: /built on trust/i });
    expect(within(story).queryByText(/photographed in/i)).toBeNull();
  });

  it('serves all five built-in photos directly from the versioned media CDN', () => {
    render(<OgabasseyV2AboutUs merchant={{ slug: 'ogabassey' }} />);

    const photos = screen.getAllByRole('img').filter((photo) =>
      photo.getAttribute('src')?.includes('ikeja-')
    );
    expect(photos).toHaveLength(5);
    for (const photo of photos) {
      expect(photo.getAttribute('src')).toMatch(
        /^https:\/\/cdn\.ogabassey\.com\/core-assets\/storefront\/ogabassey\/ikeja-[a-z-]+2023-[a-f0-9]{12}\.webp$/
      );
    }
  });

  it('prefers an Ogabassey merchant-configured headquarters photo', () => {
    render(
      <OgabasseyV2AboutUs
        merchant={{ slug: 'ogabassey', about_page: { image_url: '/configured.jpg' } }}
      />,
    );

    expect(screen.getByRole('img', { name: 'Our Team' })).toHaveAttribute(
      'src',
      '/configured.jpg',
    );
    const story = screen.getByRole('region', { name: /built on trust/i });
    expect(within(story).queryByText('Photographed in May 2023.')).toBeNull();
  });

  it('shows three extra Ikeja photos in the Ogabassey gallery', () => {
    render(<OgabasseyV2AboutUs merchant={{ slug: 'ogabassey' }} />);

    const gallery = screen.getByRole('region', { name: 'Inside our Ikeja office' });
    expect(within(gallery).getAllByRole('img')).toHaveLength(3);
    expect(within(gallery).queryByText(/photographed in/i)).toBeNull();
  });

  it('uses a published gallery in place of the Ikeja photo selection', () => {
    render(
      <OgabasseyV2AboutUs
        merchant={{
          slug: 'ogabassey',
          about_page: { gallery: ['/published.jpg'] },
        }}
      />,
    );

    const gallery = screen.getByRole('region', { name: 'Gallery' });
    expect(within(gallery).getAllByRole('img')).toHaveLength(1);
    expect(within(gallery).getByRole('img')).toHaveAttribute('src', '/published.jpg');
    expect(screen.queryByRole('region', { name: 'Inside our Ikeja office' })).toBeNull();
  });

  it('explains the Ogabassey mission and vision when no copy is configured', () => {
    render(<OgabasseyV2AboutUs merchant={{ slug: 'ogabassey' }} />);

    const mission = screen.getByRole('region', { name: 'Our Mission' });
    const vision = screen.getByRole('region', { name: 'Our Vision' });
    expect(within(mission).getByText(/spread payments over time/i)).toBeInTheDocument();
    expect(within(vision).getByText(/reduce electronic waste/i)).toBeInTheDocument();
  });

  it('preserves configured mission and vision copy', () => {
    render(
      <OgabasseyV2AboutUs
        merchant={{
          slug: 'ogabassey',
          about_page: {
            mission: 'A configured mission.',
            vision: 'A configured vision.',
          },
        }}
      />,
    );

    expect(screen.getByText('A configured mission.')).toBeInTheDocument();
    expect(screen.getByText('A configured vision.')).toBeInTheDocument();
    expect(screen.queryByText(/spread payments over time/i)).toBeNull();
  });

  it('omits photo sections when there is no merchant media', () => {
    render(<OgabasseyV2AboutUs merchant={{ about_page: { team: [], gallery: [] } }} />);

    expect(screen.queryByRole('heading', { name: 'Meet the Founder' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Our Team' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Gallery' })).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('links to the storefront homepage on a custom domain', () => {
    vi.mocked(useMerchantSafe).mockReturnValueOnce({
      basePath: '',
    } as ReturnType<typeof useMerchantSafe>);
    render(<OgabasseyV2AboutUs />);

    expect(
      screen.getByRole('link', { name: /start shopping/i }),
    ).toHaveAttribute('href', '/');
  });

  describe('without merchant data (fallback defaults)', () => {
    it('renders without crashing when no merchant prop is passed', () => {
      render(<OgabasseyV2AboutUs />);

      expect(
        screen.getByRole('heading', { level: 1 }),
      ).toBeInTheDocument();
    });

    it('uses the default headline when about_page is absent', () => {
      render(<OgabasseyV2AboutUs />);

      expect(
        screen.getByRole('heading', { level: 1 }),
      ).toHaveTextContent('Making Tech Accessible & Affordable');
    });

    it('renders the fallback story text via SafeHtml', () => {
      render(<OgabasseyV2AboutUs />);

      const safeHtmlNode = screen.getByTestId('safe-html');
      expect(safeHtmlNode).toBeInTheDocument();
      expect(safeHtmlNode.textContent).toContain('premier destination');
    });

    it('uses the default location when no business_address is provided', () => {
      render(<OgabasseyV2AboutUs />);

      expect(screen.getByText('Lagos, Nigeria')).toBeInTheDocument();
    });

    it('falls back to legacy pages.about content when present', () => {
      const merchantWithLegacy = {
        pages: { about: '<p>Legacy about content</p>' },
      };
      render(<OgabasseyV2AboutUs merchant={merchantWithLegacy} />);

      const safeHtmlNode = screen.getByTestId('safe-html');
      expect(safeHtmlNode).toHaveTextContent('Legacy about content');
    });
  });

  describe('static sections', () => {
    it('renders the stats strip with all four stats labels', () => {
      render(<OgabasseyV2AboutUs />);

      expect(screen.getByText('Happy Customers')).toBeInTheDocument();
      expect(screen.getByText('Gadgets Sold')).toBeInTheDocument();
      expect(screen.getByText('Years of Trust')).toBeInTheDocument();
      expect(screen.getByText('Team Members')).toBeInTheDocument();
    });

    it('renders the three core value headings', () => {
      render(<OgabasseyV2AboutUs />);

      expect(screen.getByRole('heading', { name: 'Quality First' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Customer Obsession' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Accessibility' })).toBeInTheDocument();
    });

    it('renders the "Why We Do What We Do" section heading', () => {
      render(<OgabasseyV2AboutUs />);

      expect(
        screen.getByRole('heading', { name: 'Why We Do What We Do' }),
      ).toBeInTheDocument();
    });

    it('advertises the approved 14-day return policy and no conflicting 7-day copy', () => {
      render(<OgabasseyV2AboutUs />);

      expect(screen.getByText('14-Day Return Policy')).toBeInTheDocument();
      expect(
        screen.queryByText(/7-day return policy/i)
      ).not.toBeInTheDocument();
    });
  });
});
