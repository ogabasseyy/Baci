import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlatformBlogStickyCta } from './platform-blog-sticky-cta';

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

describe('PlatformBlogStickyCta', () => {
  it('renders a mobile sticky CTA link to /onboarding and can be dismissed', () => {
    render(
      <PlatformBlogStickyCta
        post={{
          slug: 'how-to-start-an-online-fashion-store-nigeria',
          title: 'How to Start an Online Fashion Store in Nigeria',
          category: 'Playbooks',
          tags: ['fashion'],
          keywords: ['online boutique'],
        }}
      />
    );

    const link = screen.getByRole('link', { name: /preview store/i });
    expect(link).toHaveAttribute(
      'href',
      '/onboarding?source=blog&article=how-to-start-an-online-fashion-store-nigeria&category=fashion'
    );

    fireEvent.click(
      screen.getByRole('button', { name: /dismiss store builder bar/i })
    );

    expect(
      screen.queryByRole('link', { name: /preview store/i })
    ).not.toBeInTheDocument();
  });
});
