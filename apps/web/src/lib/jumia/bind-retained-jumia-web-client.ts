import 'server-only';
import type { JumiaClient } from './client';
import type { RetainedJumiaWebScope } from './create-retained-jumia-web-transport';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { retainedWebQuotaEnabled } from './retained-web-quota-enabled';

/** Call only on a newly loaded, already authorized request-local integration. */
export function bindRetainedJumiaWebClient(
  client: JumiaClient,
  scope: RetainedJumiaWebScope,
  signal: AbortSignal
): boolean {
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
