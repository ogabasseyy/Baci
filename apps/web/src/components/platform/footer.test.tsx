import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PLATFORM_CONFIG } from '@/config/platform';
import { PlatformFooter } from './footer';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('PlatformFooter', () => {
  it('renders real social media links instead of placeholders', () => {
    render(<PlatformFooter />);

    expect(screen.getByRole('link', { name: 'Twitter' })).toHaveAttribute(
      'href',
      PLATFORM_CONFIG.socialMedia.twitter
    );
    expect(screen.getByRole('link', { name: 'LinkedIn' })).toHaveAttribute(
      'href',
      PLATFORM_CONFIG.socialMedia.linkedin
    );
    expect(screen.getByRole('link', { name: 'Instagram' })).toHaveAttribute(
      'href',
      PLATFORM_CONFIG.socialMedia.instagram
    );
  });

  it('links to platform developer docs and includes an sr-only h2 landmark before h3 columns', () => {
    const { container } = render(<PlatformFooter />);

    expect(screen.getByRole('link', { name: 'Developers' })).toHaveAttribute(
      'href',
      '/developers'
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'Baci platform footer' })
    ).toHaveClass('sr-only');

    const levels = Array.from(
      container.querySelectorAll('h1, h2, h3, h4, h5, h6')
    ).map((el) => Number(el.tagName.slice(1)));
    expect(levels[0]).toBe(2);
    for (let i = 1; i < levels.length; i += 1) {
      expect(levels[i]).toBeLessThanOrEqual(levels[i - 1] + 1);
    }
  });
});
