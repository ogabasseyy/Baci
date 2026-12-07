import { describe, expect, it, vi } from 'vitest';
import { fetchOrderPayForMeToken } from './fetch-order-pay-for-me-token';

describe('fetchOrderPayForMeToken', () => {
  it('returns the trimmed active Pay for Me token and filters out expired links', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { token: ' pfm_0123456789abcdef0123456789abcdef ' },
      error: null,
    });
    const gt = vi.fn().mockReturnValue({ maybeSingle });
    const eq = vi.fn().mockReturnValue({ gt });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });

    const token = await fetchOrderPayForMeToken({ from } as never, 'order-1');
    expect(from).toHaveBeenCalledWith('pay_for_me_links');
    expect(select).toHaveBeenCalledWith('token');
    expect(eq).toHaveBeenCalledWith('order_id', 'order-1');
    expect(gt).toHaveBeenCalledWith('expires_at', expect.any(String));
    expect(token).toBe('pfm_0123456789abcdef0123456789abcdef');
  });

  it('returns null when query fails or link is expired / absent', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'not found' },
    });
    const gt = vi.fn().mockReturnValue({ maybeSingle });
    const eq = vi.fn().mockReturnValue({ gt });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });

    expect(
      await fetchOrderPayForMeToken({ from } as never, 'order-2')
    ).toBeNull();
    expect(gt).toHaveBeenCalledWith('expires_at', expect.any(String));
  });
});
