import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';

export function createJumiaActionSubmission() {
  let mutationMayHaveBeenSent = false;

  return {
    // Wrap only one mutation call, never preparation reads. Entering the
    // helper does not imply a send: token validation and quota still gate it.
    async submitMutation<T>(mutate: () => Promise<T>): Promise<T> {
      try {
        const result = await mutate();
        mutationMayHaveBeenSent = true;
        return result;
      } catch (error) {
        if (
          error instanceof JumiaRetainedTransportError &&
          error.phase === 'attempted'
        ) {
          mutationMayHaveBeenSent = true;
        }
        throw error;
      }
    },
    errorMessage(error: JumiaRetainedTransportError) {
      if (mutationMayHaveBeenSent) {
        return 'Jumia did not confirm this action. Check Jumia before trying again.';
      }
      return error.phase === 'attempted'
        ? 'Unable to prepare the Jumia action. No action was sent.'
        : 'Unable to submit the Jumia action. No action was sent.';
    },
  };
}
