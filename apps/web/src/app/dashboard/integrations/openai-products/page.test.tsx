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
      payout_currency: 'NGN',
    },
  });
  render(await Page());
  expect(screen.getByLabelText('Hosted URL')).toHaveValue(
    `https://${host}/feeds/openai-products.jsonl`
  );
  expect(screen.getByText(/NGN/)).toBeInTheDocument();
});
it('withholds disabled feed links', async () => {
  getMerchantForUser.mockResolvedValue({
    merchant: { slug: 'other', is_published: false },
  });
  render(await Page());
  expect(screen.queryByLabelText('Hosted URL')).toBeNull();
});
