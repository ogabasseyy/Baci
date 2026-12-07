import { describe, expect, it } from 'vitest';
import {
  CheckoutChunkLoadError,
  loadCheckoutModule,
} from './load-checkout-module';

describe('loadCheckoutModule', () => {
  it('returns the resolved module when dynamic import succeeds', async () => {
    const mod = { start: () => 'ok' };
    await expect(loadCheckoutModule(async () => mod)).resolves.toBe(mod);
  });

  it('wraps chunk rejection in CheckoutChunkLoadError and preserves cause', async () => {
    const cause = new Error('Failed to fetch dynamically imported module');
    let caught: unknown;

    try {
      await loadCheckoutModule(async () => {
        throw cause;
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CheckoutChunkLoadError);
    expect((caught as CheckoutChunkLoadError).message).toBe(
      'Could not load checkout payment handler. Please check your connection and try again.'
    );
    expect((caught as CheckoutChunkLoadError).cause).toBe(cause);
  });
});
