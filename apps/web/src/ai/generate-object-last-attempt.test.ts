import { generateObject } from 'ai';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { generateObjectWithChain } from './generate-object-with-chain';
import type { TextProvider } from './text-provider-chain';

vi.mock('ai', () => ({ generateObject: vi.fn() }));

it.each([
  [true, 5000],
  [false, 2500],
] as const)('only shares unspent time with the final eligible provider on opt-in %s', async (share, expected) => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(10000);
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  try {
    vi.mocked(generateObject)
      .mockImplementationOnce(() => {
        now.mockReturnValue(11000);
        return Promise.reject(new Error('failed'));
      })
      .mockResolvedValueOnce({ object: { ok: true } } as Awaited<
        ReturnType<typeof generateObject>
      >);
    await generateObjectWithChain({
      schema: z.object({ ok: z.boolean() }),
      chain: ['first', 'last'].map((name) => ({
        name,
        model: {} as TextProvider['model'],
      })),
      prompt: 'test',
      perProviderTimeoutMs: 2500,
      overallTimeoutMs: 6000,
      shareRemainingTimeWithLastProvider: share,
    });
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([2500, expected]);
  } finally {
    timeout.mockRestore();
    now.mockRestore();
  }
});
