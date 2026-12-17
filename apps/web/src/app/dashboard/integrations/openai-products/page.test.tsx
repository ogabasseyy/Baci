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
      slug: 'other',
      custom_domain,
      is_published: true,
      country: 'US',
      payout_currency: 'USD',
    },
  });
  render(await Page());
  expect(screen.getByLabelText('Hosted URL')).toHaveValue(
    `https://${host}/feeds/openai-products.jsonl`
  );
  expect(screen.getByText(/USD/)).toBeInTheDocument();
});
it('withholds disabled feed links', async () => {
  getMerchantForUser.mockResolvedValue({
    merchant: { slug: 'other', is_published: false },
  });
  render(await Page());
  expect(screen.queryByLabelText('Hosted URL')).toBeNull();
});

it('only offers a preview for an unconfirmed market', async () => {
  getMerchantForUser.mockResolvedValue({
    merchant: {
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
    'https://other.usebaci.com/feeds/openai-products.jsonl?preview=1'
  );
  expect(screen.queryByText(/paste the URL/i)).toBeNull();
});
