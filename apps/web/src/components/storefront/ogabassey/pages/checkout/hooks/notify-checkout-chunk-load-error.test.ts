import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/hooks/use-toast';
import { CheckoutChunkLoadError } from './load-checkout-module';
import { notifyCheckoutChunkLoadError } from './notify-checkout-chunk-load-error';

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

describe('notifyCheckoutChunkLoadError', () => {
  it('logs context, shows destructive toast, and releases submit lock', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const releaseSubmission = vi.fn();
    const error = new CheckoutChunkLoadError(new Error('Network offline'));

    notifyCheckoutChunkLoadError(error, releaseSubmission, 'Test context:');

    expect(consoleError).toHaveBeenCalledWith('Test context:', error);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Checkout Failed',
        description: error.message,
        variant: 'destructive',
      })
    );
    expect(releaseSubmission).toHaveBeenCalledOnce();
  });
});
