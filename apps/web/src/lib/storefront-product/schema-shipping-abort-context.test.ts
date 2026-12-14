import { describe, expect, it } from 'vitest';
import {
  getActiveSchemaShippingAbortSignal,
  runWithSchemaShippingAbortSignal,
} from './schema-shipping-abort-context';

describe('schema-shipping-abort-context', () => {
  it('propagates the active AbortSignal across async boundaries and clears outside the scope', async () => {
    expect(getActiveSchemaShippingAbortSignal()).toBeUndefined();

    const controller = new AbortController();
    const observed = await runWithSchemaShippingAbortSignal(
      controller.signal,
      async () => {
        await Promise.resolve();
        return getActiveSchemaShippingAbortSignal();
      }
    );

    expect(observed).toBe(controller.signal);
    expect(getActiveSchemaShippingAbortSignal()).toBeUndefined();
  });
});
