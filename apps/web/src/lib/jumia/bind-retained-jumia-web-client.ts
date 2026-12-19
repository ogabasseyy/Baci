import 'server-only';
import type { JumiaClient } from './client';
import { createRetainedJumiaWebQuotaPacer } from './create-retained-jumia-web-quota-pacer';
import type { RetainedJumiaWebScope } from './create-retained-jumia-web-transport';
import { getJumiaBaseUrl } from './helpers';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { JumiaRetainedTransportError } from './jumia-retained-transport';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { retainedWebQuotaEnabled } from './retained-web-quota-enabled';

const orderOperations = {
  'manual-orders': ['GET /orders', 'GET /orders/items'],
  'order-items': ['GET /orders/items'],
  actions: [
    'GET /orders/items',
    'GET /orders/shipment-providers',
    'POST /v2/orders/pack',
    'POST /orders/ready-to-ship',
    'PUT /orders/cancel',
    'POST /orders/print-labels',
  ],
};

// The legacy token lease/persistence and 401 retry both use this same wire.
// Never share a permit across attempts, including a refresh or another page.
function orderSender(
  client: JumiaClient,
  scope: keyof typeof orderOperations,
  caller: AbortSignal
) {
  const environment = process.env.JUMIA_ENVIRONMENT;
  if (
    (environment !== 'production' && environment !== 'staging') ||
    client.apiBase !== getJumiaBaseUrl(environment) ||
    !(caller instanceof AbortSignal)
  )
    throw new JumiaRetainedTransportError({
      phase: 'not-sent',
      reason: 'binding',
    });
  const takeTurn = createRetainedJumiaWebQuotaPacer();
  return async (url: string, init: RequestInit) => {
    const target = new URL(url);
    const refresh =
      init.method === 'POST' &&
      url === `${client.apiBase}/token` &&
      init.body instanceof URLSearchParams &&
      init.body.get('grant_type') === 'refresh_token';
    if (
      !init.signal ||
      target.origin !== client.apiBase ||
      target.href !== url ||
      target.username ||
      target.password ||
      target.hash ||
      (!refresh &&
        !orderOperations[scope].includes(`${init.method} ${target.pathname}`))
    ) {
      throw new JumiaRetainedTransportError({
        phase: 'not-sent',
        reason: 'input',
      });
    }
    const signal = AbortSignal.any([caller, init.signal]);
    // Honor disconnects through admission. Once dispatched, a rotating
    // refresh must settle under the token manager's own bounded timeout.
    const wireSignal = refresh ? init.signal : signal;
    const request: RequestInit = {
      ...init,
      signal: wireSignal,
      body: init.body?.toString(),
      redirect: 'error',
    };
    const wireFailure = (
      reason: 'cancelled' | 'transport' | 'upstream' | 'malformed',
      status?: number
    ) =>
      new JumiaRetainedTransportError(
        refresh && scope === 'actions'
          ? { phase: 'not-sent', reason: 'credential' }
          : { phase: 'attempted', reason },
        status
      );
    let admitted = false;
    const deadline = performance.now() + 30_000;
    const settle = await takeTurn(signal, (now) => deadline - now);
    try {
      const permit =
        settle && !signal.aborted
          ? await reserveJumiaRequestSlot({ signal, deadline })
          : null;
      settle?.();
      admitted = permit?.consume() === true;
    } catch {
      settle?.();
      // A failed or ambiguous reservation must not reach the provider.
    }
    if (!admitted || signal.aborted)
      throw new JumiaRetainedTransportError({
        phase: 'not-sent',
        reason: 'admission',
      });
    let response: Response;
    try {
      response = await sendJumiaSingleHttpsAttempt(url, request);
    } catch {
      // A lost acknowledgement does not mean the order mutation failed.
      throw wireFailure(wireSignal.aborted ? 'cancelled' : 'transport');
    }
    if (!response.ok) {
      discardJumiaPreflightBody(response.body);
      // Keep the existing single 401 refresh path without passing provider
      // text to legacy error handling. Token exchanges are never replayed.
      if (response.status === 401 && !refresh)
        return new Response(null, { status: 401 });
      throw wireFailure('upstream', response.status);
    }
    const read = await readBoundedJumiaPreflightJson(
      response,
      wireSignal,
      // The token manager's timeout signal bounds the dispatched refresh,
      // including its body. Keep a separate hard cap for the stream reader.
      () => {
        if (wireSignal.aborted) return 0;
        return refresh ? 30_000 : Math.max(0, deadline - performance.now());
      }
    );
    if (read.kind !== 'json')
      throw wireFailure(read.kind === 'deadline' ? 'cancelled' : 'malformed');
    return Response.json(read.body, { status: response.status });
  };
}

/** Call only on a newly loaded, already authorized request-local integration. */
export function bindRetainedJumiaWebClient(
  client: JumiaClient,
  scope: RetainedJumiaWebScope,
  signal: AbortSignal
): boolean {
  if (
    scope === 'manual-orders' ||
    scope === 'order-items' ||
    scope === 'actions'
  ) {
    client.bindWebOrderSend(() => orderSender(client, scope, signal));
    return true;
  }
  if (!retainedWebQuotaEnabled) return false;
  client.bindRetainedWebTransport({
    environment: process.env.JUMIA_ENVIRONMENT,
    scope,
    signal,
    reserve: reserveJumiaRequestSlot,
    send: sendJumiaSingleHttpsAttempt,
  });
  return true;
}
