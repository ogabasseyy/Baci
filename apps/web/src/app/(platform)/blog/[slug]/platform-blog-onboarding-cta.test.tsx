import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlatformBlogOnboardingCta } from './platform-blog-onboarding-cta';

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

describe('PlatformBlogOnboardingCta', () => {
  it('renders an accessible CTA link pointing to /onboarding', () => {
    render(
      <PlatformBlogOnboardingCta
        post={{
          slug: 'whatsapp-sellers-online-store',
          title: 'When a WhatsApp Seller Needs an Online Store',
          category: 'Workflows',
          tags: ['whatsapp'],
          keywords: ['online store'],
        }}
      />
    );

    const link = screen.getByRole('link', { name: /preview your store/i });
    expect(link).toHaveAttribute(
      'href',
      '/onboarding?source=blog&article=whatsapp-sellers-online-store'
    );
  });
});
