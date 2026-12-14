import type { FrameLocator, Page } from 'playwright-core';
import { expect, it, vi } from 'vitest';
import { verifyCheckpointRoutes } from './verify-checkpoint-routes';

function fixture(width = 120, decode = vi.fn(async () => {})) {
  const sequence: string[] = [];
  const buttons = ['home', 'collection'].map((name) => ({
    click: async () => {
      sequence.push(name);
    },
  }));
  const nav = vi.fn(() => ({
    getByRole: () => ({ all: async () => buttons }),
  }));
  const page = { getByRole: nav } as unknown as Page;
  const image = {
    evaluate: async (fn: (e: unknown) => unknown) =>
      fn({ naturalWidth: width, decode }),
  };
  const locator = vi.fn(() => ({ all: async () => [image] }));
  const frame = {
    getByRole: () => ({
      first: () => ({
        waitFor: async () => {
          sequence.push('ready');
        },
      }),
    }),
    locator,
  } as unknown as FrameLocator;
  return { sequence, nav, page, frame, decode, locator };
}
it('traverses the preview navigation in order and decodes only HTML images', async () => {
  const f = fixture();
  await verifyCheckpointRoutes(f.page, f.frame, []);
  expect(f.nav).toHaveBeenCalledWith('navigation', { name: 'Preview routes' });
  expect(f.sequence).toEqual(['home', 'ready', 'collection', 'ready']);
  expect(f.locator).toHaveBeenCalledWith('img');
  expect(f.decode).toHaveBeenCalledOnce();
});
it('rejects failed decodes and zero-width images', async () => {
  const f = fixture(
    120,
    vi.fn(async () => {
      throw Error('decode failed');
    })
  );
  await expect(verifyCheckpointRoutes(f.page, f.frame, [])).rejects.toThrow(
    'decode failed'
  );
  const empty = fixture(0);
  await expect(
    verifyCheckpointRoutes(empty.page, empty.frame, [])
  ).rejects.toThrow('Design image did not decode');
});
it('rejects page errors even after every navigation succeeded', async () => {
  const f = fixture();
  await expect(
    verifyCheckpointRoutes(f.page, f.frame, ['uncaught'])
  ).rejects.toThrow('uncaught');
});
