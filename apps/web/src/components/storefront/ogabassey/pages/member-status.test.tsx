import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OgabasseyV2MemberStatus } from './member-status';

vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => ({
    customer: { id: 'customer-1', first_name: 'Ada', last_name: 'Okafor' },
    isLoading: false,
  }),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ merchant: { id: 'merchant-1' } }),
}));

const { useLoyalty } = vi.hoisted(() => ({ useLoyalty: vi.fn() }));
vi.mock('@/hooks/use-loyalty', () => ({ useLoyalty }));

it('shows the benefits and progress for the customer’s actual tier', () => {
  useLoyalty.mockReturnValue({ pointsBalance: 53000, loading: false });
  render(<OgabasseyV2MemberStatus />);

  expect(
    screen.getByRole('heading', { name: 'Your Gold Benefits' })
  ).toBeInTheDocument();
  expect(screen.getByText('53,000 Points Collected')).toBeInTheDocument();
  expect(
    screen.getByRole('progressbar', { name: 'Progress toward Platinum' })
  ).toHaveAttribute('aria-valuenow', '6');
});

it('uses the configured loyalty ladder and progress supplied by the store', () => {
  useLoyalty.mockReturnValue({
    pointsBalance: 150,
    loading: false,
    data: {
      tier: 'silver',
      next_tier: 'vip',
      tier_progress: 42,
      points_to_next_tier: 40,
      tiers: [
        { name: 'silver', minPoints: 100, multiplier: 2, perks: [] },
        {
          name: 'vip',
          minPoints: 400,
          multiplier: null,
          perks: ['early_access'],
        },
      ],
    },
  });

  render(<OgabasseyV2MemberStatus />);

  expect(
    screen.getByRole('heading', { name: 'Your Silver Benefits' })
  ).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'VIP' })).toBeInTheDocument();
  expect(
    screen.getByRole('progressbar', { name: 'Progress toward VIP' })
  ).toHaveAttribute('aria-valuenow', '42');
  expect(screen.queryByText('Birthday Gift')).not.toBeInTheDocument();
});
