import { expect, it, vi } from 'vitest';
import { updateGiftSettings } from './share-gift-settings';

const gift = { id: 'case', name: 'Case' };
const data = { gift, percent: 10, minimum: 1, options: [gift] };
it('loads defaults, searches without discarding edits and saves percentages as entered', async () => {
  const rpc = vi.fn().mockResolvedValue({ data, error: null });
  const form = await updateGiftSettings(rpc, 'phone', 'read');
  expect(form.percent).toBe('10');
  const edited = { ...form, percent: '12.5', minimum: '5000', search: 'case' };
  const result = await updateGiftSettings(rpc, 'phone', 'search', edited);
  expect(result.percent).toBe('12.5');
  await updateGiftSettings(rpc, 'phone', 'save', result);
  expect(rpc).toHaveBeenLastCalledWith({
    p_product: 'phone',
    p_action: 'save',
    p_gift: 'case',
    p_percent: 12.5,
    p_minimum: 5000,
  });
});
it.each([
  '',
  '-1',
  '100.01',
  '1.001',
  'NaN',
])('rejects invalid percent %s', async (percent) => {
  const rpc = vi.fn();
  await expect(
    updateGiftSettings(rpc, 'phone', 'save', {
      ...data,
      percent,
      minimum: '1',
      search: '',
    })
  ).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
});
