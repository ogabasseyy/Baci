import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PlatformBlogOnboardingCta } from './platform-blog-onboarding-cta';

const SAMPLE_POST = {
  slug: 'whatsapp-sellers-online-store',
  title: 'When a WhatsApp Seller Needs an Online Store',
  category: 'Workflows',
  tags: ['whatsapp'],
  keywords: ['online store'],
};

const FASHION_POST = {
  slug: 'how-to-start-an-online-fashion-store-nigeria',
  title: 'How to Start an Online Fashion Store in Nigeria',
  category: 'Playbooks',
  tags: ['fashion'],
  keywords: ['online boutique'],
};

describe('PlatformBlogOnboardingCta', () => {
  it('renders a native GET form to /onboarding with blog attribution and store name input', () => {
    const { container } = render(
      <PlatformBlogOnboardingCta post={SAMPLE_POST} />
    );

    const form = container.querySelector('form');
    expect(form).toHaveAttribute('method', 'get');
    expect(form).toHaveAttribute('action', '/onboarding');
    expect(
      container.querySelector('input[name="source"][value="blog"]')
    ).toBeInTheDocument();
    expect(
      container.querySelector(
        'input[name="article"][value="whatsapp-sellers-online-store"]'
      )
    ).toBeInTheDocument();
    expect(
      container.querySelector('input[name="category"]')
    ).not.toBeInTheDocument();

    const input = screen.getByLabelText(/your store name/i);
    expect(input).toHaveAttribute('name', 'name');
    expect(
      screen.getByRole('button', { name: /preview your store/i })
    ).toHaveAttribute('type', 'submit');
  });

  it('includes inferred category hidden input and distinct accessible label in compact variant', () => {
    const { container } = render(
      <PlatformBlogOnboardingCta post={FASHION_POST} variant="compact" />
    );

    expect(
      container.querySelector('input[name="category"][value="fashion"]')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /preview store now/i })
    ).toHaveAttribute('type', 'submit');
  });
});
