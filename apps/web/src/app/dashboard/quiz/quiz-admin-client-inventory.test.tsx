import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { QuizAdminClient } from './quiz-admin-client';

vi.mock('@/lib/api-client', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));

const prize = {
  available: true,
  condition: 'new',
  defaultVariantId: null,
  effectiveStock: 2,
  hasVariants: false,
  id: '55555555-5555-4555-8555-555555555555',
  imageUrl: 'https://cdn.example.com/iphone.png',
  manageStock: true,
  name: 'iPhone XR',
  price: 300000,
  requiresVariantSelection: false,
  selectionId: '55555555-5555-4555-8555-555555555555:product',
  variantId: null,
  variantLabel: null,
};

describe('QuizAdminClient inventory', () => {
  it('shows an initial prize inventory error only in the product picker', async () => {
    const user = userEvent.setup();
    render(
      <QuizAdminClient
        initialPrizeProducts={[prize]}
        initialPrizeProductsError="Could not load more prize products"
      />
    );

    await user.click(
      screen.getByRole('combobox', { name: 'Search prize product inventory' })
    );
    expect(
      screen.getAllByText('Could not load more prize products')
    ).toHaveLength(1);
  });

  it('shows load-more when the initial inventory page has a cursor', async () => {
    const user = userEvent.setup();
    render(
      <QuizAdminClient initialNextCursor="42" initialPrizeProducts={[prize]} />
    );

    await user.click(
      screen.getByRole('combobox', { name: 'Search prize product inventory' })
    );
    expect(
      screen.getByRole('button', { name: 'Load more inventory' })
    ).toBeInTheDocument();
  });
});
