import 'server-only';
import { Buffer } from 'node:buffer';
import type { JumiaEnvironment } from './helpers';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import { matchesJumiaPreflightShopEvidence } from './jumia-preflight-shop-evidence';

type Scope = Readonly<{
  merchantId: string;
  integrationId: string;
  authorizationId: string;
  environment: JumiaEnvironment;
  origin: string;
  shopId: string;
  businessClientCode: string;
  countryCode: 'NG';
}>;
type Credential = Scope &
  Readonly<{
    accessToken: string;
    /** Absolute access token expiry in Unix milliseconds. */
    tokenExpiresAt: number;
  }>;
type Budget = Readonly<{ deadline: number; signal: AbortSignal }>;
type Send = (url: string, options: RequestInit) => Promise<Response>;
type Observe = (budget: Budget, admit: () => boolean) => Promise<boolean>;

const ORIGINS = {
  staging: 'https://vendor-api-staging.jumia.com',
  production: 'https://vendor-api.jumia.com',
} satisfies Record<JumiaEnvironment, string>;
const MAX_TIMER_MS = 2_147_483_647;
const MAX_IDENTITY_BYTES = 256;
const MAX_TOKEN_LENGTH = 8192;
const ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function exactIdentity(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_IDENTITY_BYTES &&
    value.trim().length > 0 &&
    !value.includes('\0') &&
    Buffer.byteLength(value) <= MAX_IDENTITY_BYTES &&
    Buffer.from(value).toString() === value
  );
}

function isId(value: unknown): boolean {
  return typeof value === 'string' && value.length === 36 && ID.test(value);
}

/** Observes one bounded read; the caller still owns freshness and proof authority. */
export function createJumiaPreflightShopsTransport(
  scope: Scope,
  credential: Credential,
  send: Send
): Readonly<{ observe: Observe }> {
  const { environment, origin, shopId, businessClientCode } = scope ?? {};
  const { accessToken, tokenExpiresAt } = credential ?? {};
  if (
    (environment !== 'staging' && environment !== 'production') ||
    origin !== ORIGINS[environment] ||
    scope.countryCode !== 'NG' ||
    !isId(scope.merchantId) ||
    !isId(scope.integrationId) ||
    !isId(scope.authorizationId) ||
    !exactIdentity(shopId) ||
    !exactIdentity(businessClientCode) ||
    credential?.environment !== environment ||
    credential.origin !== origin ||
    credential.merchantId !== scope.merchantId ||
    credential.integrationId !== scope.integrationId ||
    credential.authorizationId !== scope.authorizationId ||
    credential.shopId !== shopId ||
    credential.businessClientCode !== businessClientCode ||
    credential.countryCode !== 'NG' ||
    typeof accessToken !== 'string' ||
    accessToken.length > MAX_TOKEN_LENGTH ||
    accessToken.trim() !== accessToken ||
    !/^[\w.~+/-]+=*$/.test(accessToken) ||
    !Number.isSafeInteger(tokenExpiresAt) ||
    typeof send !== 'function'
  ) {
    return { observe: async () => false };
  }

  const requestUrl = `${ORIGINS[environment]}/shops`;
  let used = false;
  return {
    observe: async (budget, admit) => {
      if (used) return false;
      used = true;
      const { signal: callerSignal, deadline } = budget ?? {};
      if (!(callerSignal instanceof AbortSignal) || !Number.isFinite(deadline))
        return false;

      // Sample monotonic time first so a pause between clocks cannot extend
      // the token lifetime. A timer alone cannot preempt synchronous admission.
      let lastNow = performance.now();
      const initialWall = Date.now();
      const tokenDeadline = lastNow + (tokenExpiresAt - initialWall);
      if (
        !Number.isFinite(lastNow) ||
        lastNow < 0 ||
        !Number.isSafeInteger(initialWall) ||
        initialWall < 0 ||
        !Number.isFinite(tokenDeadline) ||
        tokenDeadline <= lastNow
      )
        return false;

      const timeout = new AbortController();
      const signal = AbortSignal.any([callerSignal, timeout.signal]);
      const remaining = () => {
        const now = performance.now();
        const wall = Date.now();
        if (
          signal.aborted ||
          !Number.isFinite(now) ||
          now < lastNow ||
          now >= deadline ||
          deadline - now > MAX_TIMER_MS ||
          now >= tokenDeadline ||
          !Number.isSafeInteger(wall) ||
          wall < 0 ||
          wall >= tokenExpiresAt
        ) {
          return 0;
        }
        lastNow = now;
        return Math.min(
          deadline - now,
          tokenDeadline - now,
          tokenExpiresAt - wall
        );
      };
      const delay = remaining();
      if (!delay) return false;

      let stop: () => void = () => undefined;
      const interrupted = new Promise<null>((resolve) => {
        stop = () => resolve(null);
        signal.addEventListener('abort', stop, { once: true });
      });
      const timer = setTimeout(() => timeout.abort(), Math.ceil(delay));
      const request: RequestInit = {
        method: 'GET',
        redirect: 'manual',
        cache: 'no-store',
        signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      };

      try {
        // The quota callback is synchronous; no yield, refresh, or retry follows it.
        if (!remaining()) return false;
        const decision: unknown = admit();
        if (decision !== true) {
          // An accidentally async port grants nothing; don't leak its rejection.
          if (decision instanceof Promise) void decision.catch(() => undefined);
          return false;
        }
        if (!remaining()) return false;
        const dispatched = send(requestUrl, request).then((response) => {
          if (remaining()) return response;
          // The injected send may ignore the signal and resolve after our race.
          discardJumiaPreflightBody(response?.body);
          return null;
        });
        const response = await Promise.race([dispatched, interrupted]);
        if (
          !remaining() ||
          !response ||
          response.redirected !== false ||
          response.url !== requestUrl ||
          response.status !== 200
        ) {
          discardJumiaPreflightBody(response?.body);
          return false;
        }

        const read = await readBoundedJumiaPreflightJson(
          response,
          signal,
          remaining
        );
        return (
          read.kind === 'json' &&
          !!remaining() &&
          matchesJumiaPreflightShopEvidence(read.body, {
            shopId,
            businessClientCode,
          }) &&
          !!remaining()
        );
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      }
    },
  };
}
