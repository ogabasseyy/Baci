import { logger } from '@/lib/logger';

export const OPENAI_API_BASE_URL = 'https://api.openai.com/v1';
const OPENAI_FAILOVER_STATUSES = new Set([401, 408, 429]);

export function createOpenAIFailoverFetch(backupKey: string): typeof fetch {
  // Provider instances are created per operation. Stay on the working key
  // for subsequent Responses tool steps without changing other chat turns.
  let useBackup = false;

  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = request?.url ?? String(input);
    // Keep the backup credential on the official API.
    if (!url.startsWith(`${OPENAI_API_BASE_URL}/`)) return fetch(input, init);

    const sendWithBackup = (target: RequestInfo | URL) => {
      const headers = new Headers(init?.headers ?? request?.headers);
      headers.set('Authorization', `Bearer ${backupKey}`);
      return fetch(target, { ...init, headers });
    };
    if (useBackup) return sendWithBackup(input);

    if (
      init?.body instanceof ReadableStream ||
      request?.bodyUsed ||
      request?.body?.locked
    ) {
      logger.debug({
        event: 'ogabassey_openai_key_failover_skipped',
        message: 'OpenAI request body cannot be replayed',
        reason: 'non_replayable_body',
      });
      return fetch(input, init);
    }

    const signal = init?.signal === undefined ? request?.signal : init.signal;
    const retryRequest =
      request?.body && init?.body == null ? request.clone() : null;
    try {
      const response = await fetch(input, init).catch((error: unknown) => {
        // Fetch reports transport failures as TypeError. Other exceptions
        // leave the existing provider error handling in charge.
        if (!(error instanceof TypeError)) throw error;
        return null;
      });
      if (
        response &&
        (signal?.aborted ||
          (!OPENAI_FAILOVER_STATUSES.has(response.status) &&
            response.status < 500))
      ) {
        return response;
      }
      signal?.throwIfAborted();

      // Retry once within the original deadline before the SDK consumes the error.
      void response?.body?.cancel().catch(() => undefined);
      const primaryDetails = {
        event: 'ogabassey_openai_key_failover',
        ...(response
          ? { primaryStatus: response.status }
          : { primaryFailure: 'transport' }),
      };
      const backupResponse = await sendWithBackup(retryRequest ?? input).catch(
        (error: unknown) => {
          logger.warn({
            ...primaryDetails,
            message: 'OpenAI backup request ended before an HTTP response',
            backupFailure: signal?.aborted ? 'aborted' : 'transport',
          });
          throw error;
        }
      );
      const details = {
        ...primaryDetails,
        backupStatus: backupResponse.status,
      };
      if (backupResponse.ok) {
        useBackup = true;
        logger.info({ ...details, message: 'OpenAI backup key accepted' });
      } else {
        logger.warn({ ...details, message: 'OpenAI backup request failed' });
      }
      return backupResponse;
    } finally {
      if (retryRequest && !retryRequest.bodyUsed) {
        void retryRequest.body?.cancel().catch(() => undefined);
      }
    }
  };
}
