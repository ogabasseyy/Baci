import 'server-only';
import { createHmac, randomBytes } from 'node:crypto';
import {
  awaitPromiseWithinOxygenBudget,
  getOxygenCallBudget,
  isOxygenCallBudgetExhausted,
  OxygenBudgetTimeoutError,
} from './call-budget';
import type { OxygenEnvironment } from './environment';
import { createOxygenTokenCache, type OxygenTokenCache } from './token-cache';
import { loginOxygenPartner, OxygenTransportError } from './transport';

// Tokens stay process-local. Bound identity entries limit retention; no worker
// session or user-selected tenant identity is shared across connections.
const identityKey = randomBytes(32);
const caches = new Map<string, OxygenTokenCache>();
const maxIdentities = 16;
const DEFAULT_LOGIN_TIMEOUT_MS = 30_000;

export async function oxygenRuntimeProviderToken(configuration: {
  environment: OxygenEnvironment;
  baseUrl: string;
  reference: string;
  secret: string;
}) {
  const budget = getOxygenCallBudget();
  const nowMs = Date.now();
  if (isOxygenCallBudgetExhausted(budget, nowMs)) {
    throw new OxygenTransportError('timeout');
  }

  const { environment, baseUrl, reference, secret } = configuration;
  const identity = createHmac('sha256', identityKey)
    .update(JSON.stringify([environment, baseUrl, reference, secret]))
    .digest('hex');
  let cache = caches.get(identity);
  if (cache) {
    caches.delete(identity);
  } else {
    cache = createOxygenTokenCache({
      expirySkewMs: 30_000,
      // Keep the shared login flight independent of any single caller's signal
      // or deadline; apply each caller's budget around awaiting the shared promise.
      login: (_key, credentials) =>
        loginOxygenPartner(
          { fetchImpl: fetch, timeoutMs: DEFAULT_LOGIN_TIMEOUT_MS },
          { baseUrl, reference, secret: credentials.secret }
        ),
    });
  }
  caches.set(identity, cache);
  if (caches.size > maxIdentities) {
    const oldest = caches.keys().next().value;
    if (oldest) caches.delete(oldest);
  }

  try {
    return await awaitPromiseWithinOxygenBudget(
      cache.getToken({ environment, accountLabel: identity }, { secret }),
      budget,
      nowMs
    );
  } catch (error) {
    if (error instanceof OxygenBudgetTimeoutError) {
      throw new OxygenTransportError('timeout');
    }
    throw error;
  }
}
