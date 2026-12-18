const CHUNK_LOAD_FAILURE_MESSAGE =
  'Could not load checkout payment handler. Please check your connection and try again.';

/** Tagged error thrown when a dynamically imported checkout chunk fails to load. */
export class CheckoutChunkLoadError extends Error {
  constructor(cause: unknown) {
    super(CHUNK_LOAD_FAILURE_MESSAGE, { cause });
    this.name = 'CheckoutChunkLoadError';
  }
}

/** Import a deferred checkout module and tag chunk-load failures distinctly from operational errors. */
export async function loadCheckoutModule<T>(
  loader: () => Promise<T>
): Promise<T> {
  try {
    return await loader();
  } catch (error) {
    throw new CheckoutChunkLoadError(error);
  }
}
