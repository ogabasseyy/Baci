import 'server-only';
import type { z } from 'zod';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';
import { JumiaApiError } from './jumia-api-error';
import { jumiaRetainedVendorUrl } from './jumia-retained-vendor-url';

const REQUEST_TIMEOUT_MS = 30_000;

export type JumiaRetainedRequestMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'DELETE'
  | 'PATCH';

// The existing trusted caller must authorize the operation, destination and
// credential. These values bind the opt-in to that loaded connection; they are
// not an authorization proof and must not be assembled from request input.
type Connection = Readonly<{
  integrationId: string;
  merchantId: string;
  shopId: string;
  countryCode: string | null;
  marketplaceKey: string;
  authorizationId?: string;
  environment: JumiaEnvironment;
}>;

/** A direct fetch port: honor redirect/error and signal; do not add retries. */
type Send = (url: string, init: RequestInit) => Promise<Response>;

export type JumiaRetainedTransportPorts = Readonly<{
  connection: Connection;
  signal?: AbortSignal;
  reserveVendorSlot: (options: Readonly<{ signal: AbortSignal }>) => Promise<{
    /** True only once and only before the quota authority's expiry. */
    consume: () => boolean;
  } | null>;
  sendVendorAttempt: Send;
}>;

type Failure =
  | {
      phase: 'not-sent';
      reason: 'binding' | 'credential' | 'input' | 'cancelled' | 'admission';
    }
  | {
      phase: 'attempted';
      reason: 'cancelled' | 'transport' | 'upstream' | 'malformed';
    };

/** `attempted` is not evidence a mutation failed: an acknowledgment can be lost. */
export class JumiaRetainedTransportError extends JumiaApiError {
  readonly phase: Failure['phase'];
  readonly reason: Failure['reason'];

  constructor(
    failure: Failure,
    public readonly upstreamStatus?: number
  ) {
    // Keep upstreamStatus separate. Legacy callers treating any 4xx as a
    // definitive mutation rejection must not release reservations by mistake.
    const status =
      failure.phase === 'attempted'
        ? failure.reason === 'cancelled'
          ? 408
          : 502
        : failure.reason === 'input' || failure.reason === 'binding'
          ? 500
          : 503;
    super(status, `Retained Jumia request ${failure.phase}: ${failure.reason}`);
    this.name = 'JumiaRetainedTransportError';
    this.phase = failure.phase;
    this.reason = failure.reason;
  }
}

function notSent(reason: Extract<Failure, { phase: 'not-sent' }>['reason']) {
  return new JumiaRetainedTransportError({ phase: 'not-sent', reason });
}

function attempted(
  reason: Extract<Failure, { phase: 'attempted' }>['reason'],
  upstreamStatus?: number
) {
  return new JumiaRetainedTransportError(
    { phase: 'attempted', reason },
    upstreamStatus
  );
}

function connectionOrigin(connection: Connection) {
  if (
    (connection.environment !== 'production' &&
      connection.environment !== 'staging') ||
    [
      connection.integrationId,
      connection.merchantId,
      connection.shopId,
      connection.marketplaceKey,
    ].some((value) => typeof value !== 'string' || value.trim().length === 0)
  )
    throw notSent('binding');
  return getJumiaBaseUrl(connection.environment);
}

function discard(response: Response) {
  void response.body?.cancel().catch(() => undefined);
}

async function sendOnce(
  send: Send,
  url: string,
  init: RequestInit & { signal: AbortSignal }
): Promise<Response> {
  let response: Response;
  try {
    response = await send(url, init);
  } catch {
    throw attempted(init.signal.aborted ? 'cancelled' : 'transport');
  }
  if (init.signal.aborted) {
    discard(response);
    throw attempted('cancelled');
  }
  if (
    !response.ok ||
    response.redirected ||
    (response.url && response.url !== url)
  ) {
    discard(response);
    throw attempted('upstream', response.status);
  }
  return response;
}

/** Fixed GOP/GPM attempt after binding to an already-authorized retained integration. */
export function createJumiaRetainedTransport(
  loaded: Connection,
  ports: JumiaRetainedTransportPorts,
  readJson: (
    response: Response,
    method: JumiaRetainedRequestMethod
  ) => Promise<unknown> = (response) => response.json(),
  validatePrepared?: (
    method: JumiaRetainedRequestMethod,
    url: string,
    serialized: string | undefined
  ) => void
) {
  const scope = { ...ports.connection };
  const origin = connectionOrigin(scope);
  const { signal: callerSignal, reserveVendorSlot, sendVendorAttempt } = ports;
  if (
    typeof reserveVendorSlot !== 'function' ||
    typeof sendVendorAttempt !== 'function' ||
    scope.integrationId !== loaded.integrationId ||
    scope.merchantId !== loaded.merchantId ||
    scope.shopId !== loaded.shopId ||
    scope.marketplaceKey !== loaded.marketplaceKey ||
    scope.countryCode !== loaded.countryCode ||
    scope.authorizationId !== loaded.authorizationId ||
    scope.environment !== loaded.environment
  )
    throw notSent('binding');

  return async (
    method: JumiaRetainedRequestMethod,
    path: string,
    token: string,
    schema?: z.ZodType,
    body?: unknown
  ): Promise<unknown> => {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeout])
      : timeout;
    if (signal.aborted) throw notSent('cancelled');
    if (token.length > 8192 || !/^[A-Za-z0-9._~+/-]+=*$/u.test(token)) {
      throw notSent('credential');
    }

    let url: string;
    let serialized: string | undefined;
    if (method === 'GET' ? body !== undefined : body === undefined) {
      throw notSent('input');
    }
    try {
      url = jumiaRetainedVendorUrl(origin, scope, method, path);
      if (body !== undefined) {
        serialized = JSON.stringify(body);
      }
      validatePrepared?.(method, url, serialized);
    } catch {
      throw notSent('input');
    }
    if (body !== undefined && serialized === undefined) throw notSent('input');
    const init = {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: serialized,
      signal,
      cache: 'no-store',
      redirect: 'error',
    } as const;
    if (signal.aborted) throw notSent('cancelled');
    let admitted = false;
    try {
      const permit = await reserveVendorSlot({ signal });
      admitted = !signal.aborted && permit?.consume() === true;
    } catch {
      // A failed/expired/ambiguous reservation never authorizes a send.
    }
    if (signal.aborted) throw notSent('cancelled');
    if (!admitted) throw notSent('admission');
    // No await or request construction between consumption and outbound fetch.
    const response = await sendOnce(sendVendorAttempt, url, init);
    try {
      const json = await readJson(response, method);
      const parsed = schema ? schema.parse(json) : json;
      if (signal.aborted) throw attempted('cancelled');
      return parsed;
    } catch {
      throw attempted(signal.aborted ? 'cancelled' : 'malformed');
    }
  };
}

/** Auth only, never charged to GOP/GPM. A future caller must hold a durable
 * refresh fence and settle the outcome before any later exchange or GOP read. */
export async function sendJumiaRetainedTokenRefresh(
  connection: Connection,
  input: Readonly<{
    clientId: string;
    refreshToken: string;
    signal: AbortSignal;
  }>,
  send: Send
): Promise<Response> {
  const url = `${connectionOrigin(connection)}/token`;
  const signal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  ]);
  if (signal.aborted) throw notSent('cancelled');
  if (!input.clientId.trim() || !input.refreshToken.trim())
    throw notSent('credential');
  return await sendOnce(send, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: input.clientId,
      refresh_token: input.refreshToken,
    }).toString(),
    redirect: 'error',
    cache: 'no-store',
    signal,
  });
}
