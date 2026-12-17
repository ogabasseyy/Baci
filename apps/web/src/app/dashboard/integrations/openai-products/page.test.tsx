vi.mock('next/link', () => ({ default: 'a' }));

import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Page from './page';

const { getMerchantForUser } = vi.hoisted(() => ({
  getMerchantForUser: vi.fn(),
}));
vi.mock('@/lib/merchant-server', () => ({ getMerchantForUser }));
it.each([
  ['example.com', 'example.com'],
  [undefined, 'other.usebaci.com'],
])('shows the current shop feed for %s', async (custom_domain, host) => {
  getMerchantForUser.mockResolvedValue({
    merchant: {
      id: 'shop-id',
      slug: 'other',
      custom_domain,
      is_published: true,
      country: 'US',
      payout_currency: 'USD',
    },
  });
  render(await Page());
  expect(screen.getByLabelText('Hosted URL')).toHaveValue(
    `https://${host}/feeds/openai-products.jsonl.gz?merchant_id=shop-id`
  );
  expect(screen.getByText(/USD/)).toBeInTheDocument();
});
it('withholds disabled feed links', async () => {
  getMerchantForUser.mockResolvedValue({
    merchant: { id: 'shop-id', slug: 'other', is_published: false },
  });
  render(await Page());
  expect(screen.queryByLabelText('Hosted URL')).toBeNull();
});

it('only offers a preview for an unconfirmed market', async () => {
  getMerchantForUser.mockResolvedValue({
    merchant: {
      id: 'shop-id',
      slug: 'other',
      country: 'NG',
      payout_currency: 'NGN',
      is_published: true,
    },
  });
  render(await Page());
  expect(screen.queryByLabelText('Hosted URL')).toBeNull();
  expect(
    screen.getByRole('link', { name: /preview catalogue/i })
  ).toHaveAttribute(
    'href',
    'https://other.usebaci.com/feeds/openai-products.jsonl.gz?merchant_id=shop-id&preview=1'
  );
  expect(screen.queryByText(/paste the URL/i)).toBeNull();
});

it('uses a local merchant host and explains withdrawal', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  try {
    getMerchantForUser.mockResolvedValue({
      merchant: {
        id: 'shop-id',
        slug: 'other',
        country: 'US',
        payout_currency: 'USD',
        is_published: true,
      },
    });
    render(await Page());
    expect(screen.getByLabelText('Hosted URL')).toHaveValue(
      'http://other.localhost:3000/feeds/openai-products.jsonl.gz?merchant_id=shop-id'
    );
    expect(screen.getByText(/is_eligible_search/)).toBeInTheDocument();
  } finally {
    vi.unstubAllEnvs();
  }
});
