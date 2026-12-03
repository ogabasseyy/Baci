import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import RewardsLayout, { metadata } from './layout';

vi.mock('@/app/(storefront)/[slug]/customer-auth-layout', () => ({
  default: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { slug: string };
  }) => (
    <section aria-label={`Customer session for ${params.slug}`}>
      {children}
    </section>
  ),
}));

describe('RewardsLayout', () => {
  it('marks rewards routes noindex and nofollow', () => {
    expect(metadata.robots).toMatchObject({ follow: false, index: false });
  });

  it('provides a merchant-scoped customer session to the rewards page', async () => {
    render(
      await RewardsLayout({
        children: <div>Rewards content</div>,
        params: Promise.resolve({ slug: 'ogabassey.com' }),
      })
    );

    expect(
      screen.getByRole('region', { name: 'Customer session for ogabassey.com' })
    ).toHaveTextContent('Rewards content');
  });
});
