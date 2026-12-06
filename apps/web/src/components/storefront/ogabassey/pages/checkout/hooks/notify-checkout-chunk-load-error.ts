import { toast } from '@/hooks/use-toast';
import type { CheckoutChunkLoadError } from './load-checkout-module';

/** Notify the shopper and release the submit fence when a checkout chunk fails to load. */
export function notifyCheckoutChunkLoadError(
  error: CheckoutChunkLoadError,
  releaseSubmission: () => void,
  context: string
): void {
  console.error(context, error);
  toast({
    title: 'Checkout Failed',
    description: error.message,
    variant: 'destructive',
  });
  releaseSubmission();
}
