import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { requestLegacyJumiaJson } from './request-legacy-jumia-json';

describe('unselected historical Jumia HTTP path', () => {
  it('retains the original GET 401 then durable-refresh-before-retry order', async () => {
    const seen: string[] = [];
    const send = async (_url: string, init: RequestInit) => {
      seen.push(new Headers(init.headers).get('authorization') ?? '');
      return seen.length === 1
        ? new Response(null, { status: 401 })
        : Response.json({ ok: true });
    };
    await expect(
      requestLegacyJumiaJson(
        'https://synthetic.invalid/shops',
        'GET',
        'old',
        undefined,
        undefined,
        send,
        async () => {
          seen.push('refresh');
          return 'new';
        }
      )
    ).resolves.toEqual({ ok: true });
    expect(seen).toEqual(['Bearer old', 'refresh', 'Bearer new']);
  });
  it('does not retry after refresh persistence rejects', async () => {
    const send = vi.fn(async () => new Response(null, { status: 401 }));
    await expect(
      requestLegacyJumiaJson(
        'https://synthetic.invalid/shops',
        'GET',
        'old',
        undefined,
        undefined,
        send,
        () => Promise.reject(new Error('did not persist'))
      )
    ).rejects.toThrow('did not persist');
    expect(send).toHaveBeenCalledOnce();
  });

  it('preserves schema errors for calls without a bound order sender', async () => {
    const send = vi.fn(async () => Response.json({ total: 'not-a-number' }));
    await expect(
      requestLegacyJumiaJson(
        'https://synthetic.invalid/legacy',
        'POST',
        'old',
        z.object({ total: z.number() }),
        { requested: true },
        send,
        vi.fn()
      )
    ).rejects.toBeInstanceOf(z.ZodError);
    expect(send).toHaveBeenCalledOnce();
  });
});
