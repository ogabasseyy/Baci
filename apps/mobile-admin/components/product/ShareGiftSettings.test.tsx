import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import { ShareGiftSettings } from './ShareGiftSettings';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
it('searches on demand and saves the chosen gift and custom profit settings', async () => {
  const gift = { id: 'case', name: 'Phone case' };
  rpc.mockResolvedValue({
    data: { gift: null, options: [gift], percent: 10, minimum: 1 },
    error: null,
  });
  render(<ShareGiftSettings colors={LIGHT_COLORS} productId="phone" />);
  const rate = await screen.findByLabelText('Commission (% of profit)');
  expect((rate as HTMLInputElement).value).toBe('10');
  expect(screen.queryByText('Phone case')).toBeNull();
  fireEvent.change(rate, { target: { value: '15' } });
  fireEvent.change(screen.getByLabelText('Minimum profit (₦)'), {
    target: { value: '3000' },
  });
  fireEvent.click(screen.getByText('Search accessories'));
  fireEvent.click(await screen.findByText('Phone case'));
  fireEvent.click(screen.getByText('Save Share & Earn'));
  await screen.findByText('Share & Earn saved.');
  expect(rpc).toHaveBeenLastCalledWith('share_gift_settings', {
    p_product: 'phone',
    p_action: 'save',
    p_percent: 15,
    p_minimum: 3000,
    p_gift: 'case',
  });
});
