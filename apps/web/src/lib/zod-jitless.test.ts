import { afterEach, describe, expect, it, vi } from 'vitest';
import { config as configureZod } from 'zod/v4/core';

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  configureZod({ jitless: undefined });
});

describe('zod-jitless', () => {
  it('enables jitless mode across Zod v4 entrypoints on import', async () => {
    await import('./zod-jitless');

    const [
      { z },
      { config: v4Config },
      { config: miniConfig },
      { globalConfig },
    ] = await Promise.all([
      import('zod'),
      import('zod/v4'),
      import('zod/mini'),
      import('zod/v4/core'),
    ]);

    expect(z.config().jitless).toBe(true);
    expect(v4Config().jitless).toBe(true);
    expect(miniConfig().jitless).toBe(true);
    expect(globalConfig.jitless).toBe(true);
  });

  it('prevents schema construction and parsing from invoking Function', async () => {
    await import('./zod-jitless');

    const { z } = await import('zod');

    const OriginalFunction = globalThis.Function;
    const functionSpy = vi.fn();
    const FunctionProxy = new Proxy(OriginalFunction, {
      construct(target, argArray, newTarget) {
        functionSpy(...argArray);
        return Reflect.construct(target, argArray, newTarget);
      },
      apply(target, thisArg, argArray) {
        functionSpy(...argArray);
        return Reflect.apply(target, thisArg, argArray);
      },
    });
    vi.stubGlobal('Function', FunctionProxy);

    const schema = z.object({
      id: z.string(),
      quantity: z.number().int().positive(),
    });

    expect(schema.parse({ id: 'sku-1', quantity: 2 })).toEqual({
      id: 'sku-1',
      quantity: 2,
    });
    expect(functionSpy).not.toHaveBeenCalled();
  });
});
