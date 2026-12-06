import { describe, expect, it, vi } from 'vitest';
import { fetchOrderPayForMeToken } from './fetch-order-pay-for-me-token';

describe('fetchOrderPayForMeToken', () => {
  it('returns the trimmed Pay for Me token when present', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { token: ' pfm_0123456789abcdef0123456789abcdef ' },
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });

    const token = await fetchOrderPayForMeToken({ from } as never, 'order-1');
    expect(from).toHaveBeenCalledWith('pay_for_me_links');
    expect(select).toHaveBeenCalledWith('token');
    expect(eq).toHaveBeenCalledWith('order_id', 'order-1');
    expect(token).toBe('pfm_0123456789abcdef0123456789abcdef');
  });

  it('returns null when query fails or no link exists', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'not found' },
    });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });

    expect(
      await fetchOrderPayForMeToken({ from } as never, 'order-2')
    ).toBeNull();
  });
});
