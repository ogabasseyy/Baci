import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MerchantAboutPage } from '@/types/about-page';
import { AboutUsMedia } from './about-us-media';

vi.mock('next/image', () => ({
  default: ({
    alt,
    height,
    loading,
    sizes,
    src,
    unoptimized,
    width,
  }: {
    alt: string;
    height?: number;
    loading?: 'eager' | 'lazy';
    sizes?: string;
    src: string;
    unoptimized?: boolean;
    width?: number;
  }) => (
    <img
      alt={alt}
      data-unoptimized={unoptimized ? 'true' : 'false'}
      height={height}
      loading={loading}
      sizes={sizes}
      src={src}
      width={width}
    />
  ),
}));

describe('AboutUsMedia', () => {
  it('offers a captioned, click-to-play founder story only for Ogabassey', () => {
    const { rerender } = render(<AboutUsMedia content={{}} isOgabassey />);
    const player = screen.getByLabelText('Why I started Ogabassey', {
      selector: 'video',
    });
    expect(player).toHaveAttribute('controls');
    expect(player).toHaveAttribute('playsinline');
    expect(player).toHaveAttribute('preload', 'none');
    expect(player).not.toHaveAttribute('autoplay');
    expect(player.getAttribute('poster')).toMatch(/founder-story-.*\.jpg$/);
    expect(player.querySelector('source')?.src).toMatch(
      /founder-story-.*\.mp4$/
    );
    expect(
      player.querySelector('track[kind="captions"][srclang="en"]')
    ).toHaveAttribute('src', expect.stringMatching(/\.vtt$/));
    rerender(
      <AboutUsMedia content={{ founder_name: 'Ada' }} isOgabassey={false} />
    );
    expect(screen.queryByLabelText('Why I started Ogabassey')).toBeNull();
  });

  it('renders founder, team with validated LinkedIn links, and custom gallery', () => {
    const content: MerchantAboutPage = {
      founded_year: 2018,
      founder_bio: 'Building trusted tech retail.',
      founder_image: 'https://cdn.ogabassey.com/founder.webp',
      founder_name: 'Ada Lovelace',
      gallery: ['https://cdn.ogabassey.com/showroom.webp'],
      team: [
        {
          bio: 'Leads operations.',
          image: 'https://cdn.ogabassey.com/tunde.webp',
          name: 'Tunde',
          role: 'COO',
          social_links: { linkedin: 'https://linkedin.com/in/tunde' },
        },
        {
          name: 'Unsafe Link User',
          role: 'Advisor',
          social_links: { linkedin: 'javascript:alert(1)' },
        },
      ],
    };

    render(<AboutUsMedia content={content} isOgabassey />);

    expect(
      screen.getByRole('heading', { name: 'Meet the Founder' })
    ).toBeInTheDocument();
    expect(screen.getByText('Founded in 2018')).toBeInTheDocument();
    expect(screen.getByAltText('Ada Lovelace')).toHaveAttribute(
      'loading',
      'lazy'
    );

    const validLinkedIn = screen.getByRole('link', {
      name: 'LinkedIn profile for Tunde',
    });
    expect(validLinkedIn).toHaveAttribute(
      'href',
      'https://linkedin.com/in/tunde'
    );
    expect(validLinkedIn).toHaveAttribute('rel', 'noopener noreferrer');
    expect(
      screen.queryByRole('link', {
        name: 'LinkedIn profile for Unsafe Link User',
      })
    ).toBeNull();

    expect(
      screen.getByRole('heading', { name: 'Gallery' })
    ).toBeInTheDocument();
    expect(screen.getByAltText('Gallery photo 1')).toHaveAttribute(
      'data-unoptimized',
      'false'
    );
  });

  it('renders the Ikeja office gallery for Ogabassey when custom gallery is empty', () => {
    render(<AboutUsMedia content={{}} isOgabassey />);

    expect(
      screen.queryByRole('heading', { name: 'Meet the Founder' })
    ).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Our Team' })).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Inside our Ikeja office' })
    ).toBeInTheDocument();

    const galleryList = screen.getByRole('list');
    expect(galleryList).toHaveAttribute('data-ikeja', 'true');
    const images = screen.getAllByRole('img');
    expect(images).toHaveLength(3);
    for (const image of images) {
      expect(image).toHaveAttribute('data-unoptimized', 'true');
    }
  });

  it('renders nothing when non-Ogabassey content has no founder, team, or gallery', () => {
    const { container } = render(
      <AboutUsMedia content={{}} isOgabassey={false} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
