import { render, screen } from '@testing-library/react';
import { createContext, type ReactNode, useContext } from 'react';
import { describe, expect, it, vi } from 'vitest';

const CustomerTenant = createContext<string | null>(null);

vi.mock('@/app/(storefront)/[slug]/customer-auth-layout', () => ({
  default: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { slug: string };
  }) => (
    <CustomerTenant.Provider value={params.slug}>
      {children}
    </CustomerTenant.Provider>
  ),
}));

import RewardsLayout, { metadata } from './layout';

describe('RewardsLayout', () => {
  it('marks rewards routes noindex and nofollow', () => {
    expect(metadata.robots).toMatchObject({ follow: false, index: false });
  });

  it.each([
    'Ogabassey.com',
    'Custom-Store',
  ])('passes %s to the shared auth boundary for the rewards subtree', async (slug) => {
    function RewardsAuthConsumer() {
      const tenant = useContext(CustomerTenant);
      return <div>{tenant ?? 'Missing customer auth'}</div>;
    }

    render(
      await RewardsLayout({
        children: <RewardsAuthConsumer />,
        params: Promise.resolve({ slug }),
      })
    );
    expect(screen.getByText(slug)).toBeInTheDocument();
  });
});
