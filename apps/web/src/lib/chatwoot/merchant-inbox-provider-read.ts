import 'server-only';

import type { MerchantInboxBinding } from './merchant-inbox-config';

export const MERCHANT_INBOX_REQUEST_TIMEOUT_MS = 8_000;

// Avoid starting a second request when the remaining budget barely covers connection setup.
const MINIMUM_RETRY_BUDGET_MS = 500;

// A 429 asks callers to slow down. An immediate retry would add load.
const TRANSIENT_STATUSES = new Set([408, 500, 502, 503, 504]);
const TRANSIENT_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

type ReadFailure = {
  ok: false;
  status: number | null;
  reason: 'timeout' | 'transport' | 'http' | 'invalid_json';
  retryable: boolean;
};

type ReadResult = { ok: true; body: unknown } | ReadFailure;

function isTransientTransportError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { cause } = error;
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    typeof cause.code === 'string' &&
    TRANSIENT_CODES.has(cause.code)
  );
}

async function readAttempt(
  url: URL,
  init: RequestInit,
  timeoutMs: number
): Promise<ReadResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let status: number | null = null;
  try {
    const response = await fetch(url, {
      ...init,
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    status = response.status;
    if (!response.ok) {
      void response.body?.cancel().catch(() => {
        // The deadline or upstream may already have closed the stream.
      });
      return {
        ok: false,
        status,
        reason: 'http',
        retryable: TRANSIENT_STATUSES.has(status),
      };
    }
    return { ok: true, body: await response.json() };
  } catch (error) {
    const timedOut =
      signal.aborted ||
      (error instanceof Error && error.name === 'TimeoutError');
    const invalidJson = error instanceof SyntaxError;
    return {
      ok: false,
      status,
      reason: timedOut ? 'timeout' : invalidJson ? 'invalid_json' : 'transport',
      retryable: timedOut || isTransientTransportError(error),
    };
  }
}

/** Retries idempotent reads once within the provider's existing latency budget. */
async function readWithRetry(
  url: URL,
  path: string,
  init: RequestInit
): Promise<ReadResult> {
  const start = performance.now();
  // Keep the full deadline for a successful first read.
  const first = await readAttempt(url, init, MERCHANT_INBOX_REQUEST_TIMEOUT_MS);
  const elapsed = performance.now() - start;
  const remaining = Math.floor(MERCHANT_INBOX_REQUEST_TIMEOUT_MS - elapsed);
  const retried =
    !first.ok && first.retryable && remaining >= MINIMUM_RETRY_BUDGET_MS;
  const result = retried ? await readAttempt(url, init, remaining) : first;
  const elapsedMs = Math.round(performance.now() - start);
  const safePath = path.replace(/\/\d+/g, '/:id');
  if (!result.ok) {
    console.error('[merchant-inbox] provider request failed', {
      path: safePath,
      attempts: retried ? 2 : 1,
      elapsedMs,
      status: result.status,
      reason: result.reason,
    });
  } else if (!first.ok) {
    console.warn('[merchant-inbox] provider read recovered', {
      path: safePath,
      elapsedMs,
      status: first.status,
      reason: first.reason,
    });
  }
  return result;
}

export function readMerchantInboxProvider(
  url: URL,
  path: string,
  apiAccessToken: string
): Promise<ReadResult> {
  return readWithRetry(url, path, {
    method: 'GET',
    headers: { accept: 'application/json', api_access_token: apiAccessToken },
  });
}

type ConversationFilter = {
  attribute_key: 'display_id' | 'labels' | 'created_at';
  filter_operator: 'equal_to' | 'is_greater_than';
  values: (number | string)[];
  query_operator?: 'AND' | null;
};

/** Chatwoot's conversation filter is a read that accepts criteria in a POST body. */
export function filterMerchantInboxProvider(
  binding: MerchantInboxBinding,
  filters: ConversationFilter[],
  page?: number
): Promise<ReadResult> {
  const path = '/conversations/filter';
  const url = new URL(
    `/api/v1/accounts/${binding.accountId}${path}`,
    binding.apiOrigin
  );
  if (page !== undefined) url.searchParams.set('page', String(page));
  return readWithRetry(url, path, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      api_access_token: binding.apiAccessToken,
    },
    body: JSON.stringify({
      payload: [
        {
          attribute_key: 'inbox_id',
          filter_operator: 'equal_to',
          values: [binding.inboxId],
          query_operator: 'AND',
        },
        ...filters,
      ],
    }),
  });
}
