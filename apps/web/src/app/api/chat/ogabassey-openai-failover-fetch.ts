import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';

export const OPENAI_API_BASE_URL = 'https://api.openai.com/v1';
const OPENAI_FAILOVER_STATUSES = new Set([401, 408, 429]);

// Workers share only fingerprints of credential pairs, never bearer tokens.
// Ordinary throttling must not suppress a healthy key for other shoppers.
const exhaustedUntil = new Map<string, number>();
// Share only the outcome of the first credential check. No response,
// shopper data or caller signal crosses requests. Healthy pairs skip the gate.
const checking = new Map<string, Promise<boolean>>();
const healthyUntil = new Map<string, number>();
function remember(map: Map<string, number>, pair: string) {
  for (const [key, until] of map) {
    if (until <= Date.now() || map.size >= 32) map.delete(key);
  }
  map.set(pair, Date.now() + 600_000);
}
async function awaitProbe(
  result: Promise<boolean>,
  signal?: AbortSignal | null
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  try {
    return await Promise.race([
      result,
      new Promise<boolean>((resolve) => {
        stop = () => resolve(false);
        signal?.addEventListener('abort', stop, { once: true });
        timer = setTimeout(stop, 850);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener('abort', stop);
  }
}
async function isBillingFailure(response: Response) {
  if (response.body?.locked) return false;
  const reader = response.body?.getReader();
  if (!reader) return false;
  const timer = setTimeout(() => {
    void reader.cancel().catch(() => undefined);
  }, 150);
  try {
    const decoder = new TextDecoder();
    let body = '';
    while (body.length < 8192) {
      const chunk = await reader.read();
      if (chunk.done) {
        const { error } = JSON.parse(body + decoder.decode());
        return (
          error?.code === 'credit_balance_exhausted' ||
          error?.code === 'insufficient_quota' ||
          error?.type === 'insufficient_quota'
        );
      }
      if (chunk.value.byteLength > 8192) break;
      body += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    // An unreadable error gives no evidence of a billing outage.
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
  }
  return false;
}

export function createOpenAIFailoverFetch(backupKey: string): typeof fetch {
  // Provider instances are created per operation. Stay on the working key
  // for subsequent tool steps. Only confirmed billing failures span turns.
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
    const auth = new Headers(init?.headers ?? request?.headers).get(
      'authorization'
    );
    const pair = auth
      ? createHash('sha256')
          .update(JSON.stringify([auth, backupKey]))
          .digest('hex')
      : null;
    if (useBackup || (pair && (exhaustedUntil.get(pair) ?? 0) > Date.now()))
      return sendWithBackup(input);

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
    signal?.throwIfAborted();
    const active = pair && checking.get(pair);
    if (active) {
      const depleted = await awaitProbe(active, signal);
      signal?.throwIfAborted();
      if (depleted) return sendWithBackup(input);
    }
    const retryRequest =
      request?.body && init?.body == null ? request.clone() : null;
    let ownsProbe = false;
    let finish: ((depleted: boolean) => void) | undefined;
    if (
      pair &&
      !active &&
      checking.size < 32 &&
      (healthyUntil.get(pair) ?? 0) <= Date.now()
    ) {
      const probe = new Promise<boolean>((resolve) => {
        finish = resolve;
      });
      checking.set(pair, probe);
      ownsProbe = true;
    }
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
        if (pair && response.ok) remember(healthyUntil, pair);
        return response;
      }
      signal?.throwIfAborted();

      // Retry once within the original deadline before the SDK consumes the error.
      const billing =
        pair && response?.status === 429 ? isBillingFailure(response) : null;
      if (billing) {
        const complete = finish;
        finish = undefined;
        void billing.then((depleted) => complete?.(depleted));
      } else {
        finish?.(false);
        void response?.body?.cancel().catch(() => undefined);
      }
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
        if (pair && billing) {
          void billing.then((exhausted) => {
            if (!exhausted) return;
            healthyUntil.delete(pair);
            remember(exhaustedUntil, pair);
          });
        }
        logger.info({ ...details, message: 'OpenAI backup key accepted' });
      } else {
        logger.warn({ ...details, message: 'OpenAI backup request failed' });
      }
      return backupResponse;
    } finally {
      finish?.(false);
      if (pair && ownsProbe) checking.delete(pair);
      if (retryRequest && !retryRequest.bodyUsed) {
        void retryRequest.body?.cancel().catch(() => undefined);
      }
    }
  };
}
