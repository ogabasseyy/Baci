import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import {
  type JumiaHistoryLifecycleScope,
  JumiaHistoryLifecycleScopeSchema,
} from '@/schemas/jumia/history-lifecycle';
import { JUMIA_HISTORY_MAX_DECODED_BYTES } from '@/schemas/jumia/history-observation';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { readJumiaHistoryCatalogBody } from './jumia-history-catalog-reader-response';
import type {
  JumiaHistoryGetPermit,
  JumiaHistoryPageReader,
  JumiaHistoryPageReadRequest,
} from './jumia-history-observation-read';

const ORIGINS = Object.freeze({
  production: 'https://vendor-api.jumia.com',
  staging: 'https://vendor-api-staging.jumia.com',
});
const MAX_GRANT_REVISION = 9_223_372_036_854_775_807n;
const MAX_READ_MS = 10_000;
const QUOTA_HANDOFF_MS = 250;
const UNAVAILABLE = Object.freeze({ kind: 'unavailable' } as const);

export type JumiaHistoryCatalogBinding = Readonly<{
  merchantId: string;
  integrationId: string;
  authorizationId: string;
  grantRevision: string;
  environment: 'production' | 'staging';
  scope: Readonly<JumiaHistoryLifecycleScope>;
}>;

export type JumiaHistoryCatalogRead = Readonly<{
  binding: JumiaHistoryCatalogBinding;
  query: JumiaHistoryPageReadRequest['query'];
}>;

export type JumiaHistoryCatalogCredential = Readonly<{
  claims: JumiaHistoryCatalogRead;
  activeBusinessClientCodes: readonly string[];
  accessToken: string;
  expiresAt: number;
}>;

type ReadControl = Readonly<{
  signal: AbortSignal;
  /** Absolute Unix milliseconds; isCurrent() checks the local timing fence. */
  deadline: number;
  isCurrent: () => boolean;
}>;

type SingleGet = Readonly<{
  method: 'GET';
  redirect: 'error';
  cache: 'no-store';
  signal: AbortSignal;
  headers: Readonly<Record<string, string>>;
}>;

export type JumiaHistoryCatalogPorts = Readonly<{
  /** Restricted server resolver. Derive claims independently, not by echoing read. */
  readCredential: (
    read: JumiaHistoryCatalogRead,
    control: ReadControl
  ) => Promise<JumiaHistoryCatalogCredential | null>;
  /** Reserve a fresh one-shot slot from the trusted shared Jumia quota. */
  reserveQuota: (
    read: JumiaHistoryCatalogRead,
    control: ReadControl
  ) => Promise<Readonly<{ consume: () => boolean }> | null>;
  /** Direct HTTPS only, no redirect, replay or fetch. Obtain the request from
   * admitWire at the wire site, after preparation, and dispatch synchronously. */
  sendOnce: (
    wire: Readonly<{
      signal: AbortSignal;
      admitWire: () => Readonly<{ url: string; init: SingleGet }> | null;
    }>
  ) => Promise<Response>;
}>;

function pinBinding(
  expected: JumiaHistoryCatalogBinding
): JumiaHistoryCatalogBinding | null {
  const {
    merchantId,
    integrationId,
    authorizationId,
    grantRevision,
    environment,
  } = expected;
  const scope = JumiaHistoryLifecycleScopeSchema.safeParse(expected.scope);
  const uuid = JumiaHistoryLifecycleScopeSchema.shape.shopId;
  if (
    !scope.success ||
    scope.data.countryCode !== 'NG' ||
    scope.data.businessClientCode.trim() !== scope.data.businessClientCode ||
    /[\p{Cc}]/u.test(scope.data.businessClientCode) ||
    ['default', 'oauth'].includes(
      scope.data.businessClientCode.toLowerCase()
    ) ||
    ![merchantId, integrationId, authorizationId].every(
      (id) => uuid.safeParse(id).success
    ) ||
    typeof grantRevision !== 'string' ||
    !/^[1-9][0-9]{0,18}$/u.test(grantRevision) ||
    BigInt(grantRevision) > MAX_GRANT_REVISION ||
    (environment !== 'production' && environment !== 'staging')
  )
    return null;

  return Object.freeze({
    merchantId,
    integrationId,
    authorizationId,
    grantRevision,
    environment,
    scope: Object.freeze(scope.data),
  });
}

function exactRead(
  binding: JumiaHistoryCatalogBinding,
  { query, scope }: JumiaHistoryPageReadRequest
): JumiaHistoryCatalogRead | null {
  if (!query || !isDeepStrictEqual(scope, binding.scope)) return null;
  const cursor = query.cursor;
  if (cursor !== null && !jumiaPreflightCursorSchema.safeParse(cursor).success)
    return null;
  const { shopId, sellerSku } = binding.scope;
  const pinnedQuery = Object.freeze({ shopId, sellerSku, cursor });
  return isDeepStrictEqual(query, pinnedQuery)
    ? Object.freeze({ binding, query: pinnedQuery })
    : null;
}

function readUrl({ binding, query }: JumiaHistoryCatalogRead): string {
  const url = new URL('/catalog/products', ORIGINS[binding.environment]);
  url.searchParams.set('shopId', query.shopId);
  url.searchParams.set('sellerSku', query.sellerSku);
  if (query.cursor !== null) url.searchParams.set('token', query.cursor);
  return url.href;
}

function boundBearer(
  read: JumiaHistoryCatalogRead,
  credential: JumiaHistoryCatalogCredential
) {
  const { accessToken, expiresAt } = credential;
  return isDeepStrictEqual(credential.claims, read) &&
    isDeepStrictEqual(credential.activeBusinessClientCodes, [
      read.binding.scope.businessClientCode,
    ]) &&
    typeof accessToken === 'string' &&
    accessToken.length <= 8_192 &&
    accessToken.trim() === accessToken &&
    /^[\w.~+/-]+=*$/u.test(accessToken) &&
    Number.isSafeInteger(expiresAt)
    ? { accessToken, expiresAt }
    : null;
}

/** Unmounted reader. Construct only from trusted server authority, never from
 * request claims. Its only byte consumer is the bounded observation parser. */
export function makeJumiaHistoryCatalogReader(
  expected: JumiaHistoryCatalogBinding,
  ports: JumiaHistoryCatalogPorts
): JumiaHistoryPageReader {
  const unavailable = async () => UNAVAILABLE;
  try {
    const binding = pinBinding(expected);
    const { readCredential, reserveQuota, sendOnce } = ports;
    if (
      !binding ||
      typeof readCredential !== 'function' ||
      typeof reserveQuota !== 'function' ||
      typeof sendOnce !== 'function'
    )
      return unavailable;
    const seenReceipts = new WeakSet<object>();
    return async (request) => {
      try {
        const {
          signal: parent,
          deadline: callerDeadline,
          maxDecodedBytes,
          admitGet,
        } = request;
        const now = createJumiaDeadlineClock();
        const startedAt = now();
        const read = exactRead(binding, request);
        if (
          !read ||
          !(parent instanceof AbortSignal) ||
          parent.aborted ||
          !Number.isSafeInteger(callerDeadline) ||
          callerDeadline <= startedAt ||
          !Number.isSafeInteger(maxDecodedBytes) ||
          maxDecodedBytes <= 0 ||
          maxDecodedBytes > JUMIA_HISTORY_MAX_DECODED_BYTES ||
          typeof admitGet !== 'function'
        )
          return UNAVAILABLE;

        const timeout = new AbortController();
        const signal = AbortSignal.any([parent, timeout.signal]);
        let deadline = Math.min(callerDeadline, startedAt + MAX_READ_MS);
        const open = () => !signal.aborted && now() < deadline;
        const interrupted = Promise.withResolvers<typeof UNAVAILABLE>();
        const stop = () => interrupted.resolve(UNAVAILABLE);
        signal.addEventListener('abort', stop, { once: true });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const arm = (until: number) => {
          clearTimeout(timer);
          timer = setTimeout(
            () => timeout.abort(),
            Math.max(0, Math.ceil(until - now()))
          );
        };
        const run = async () => {
          if (!open()) return UNAVAILABLE;
          const credential = await readCredential(
            read,
            Object.freeze({ signal, deadline, isCurrent: open })
          );
          if (!credential || !open()) return UNAVAILABLE;
          const bearer = boundBearer(read, credential);
          if (!bearer) return UNAVAILABLE;
          const { accessToken, expiresAt } = bearer;
          deadline = Math.min(deadline, expiresAt);
          if (!open()) return UNAVAILABLE;
          const url = readUrl(read);
          const quotaUntil = Math.min(deadline, now() + QUOTA_HANDOFF_MS);
          const canSend = () => open() && now() < quotaUntil;
          arm(quotaUntil);
          if (!canSend()) return UNAVAILABLE;
          const quota = await reserveQuota(
            read,
            Object.freeze({ signal, deadline: quotaUntil, isCurrent: canSend })
          );
          if (!quota || seenReceipts.has(quota)) return UNAVAILABLE;
          // A stale or otherwise rejected acknowledgement cannot be reused.
          seenReceipts.add(quota);
          if (!canSend()) return UNAVAILABLE;
          const init = Object.freeze({
            method: 'GET',
            redirect: 'error',
            cache: 'no-store',
            signal,
            headers: Object.freeze({
              authorization: `Bearer ${accessToken}`,
              accept: 'application/json',
              'accept-encoding': 'identity',
              'cache-control': 'no-cache, no-store',
            }),
          } as const);
          let asked = false;
          let permit: JumiaHistoryGetPermit | null = null;
          const admitWire = () => {
            if (asked) return null;
            asked = true;
            if (!canSend() || quota.consume() !== true || !canSend())
              return null;
            const admitted = admitGet();
            if (!admitted) return null;
            arm(deadline);
            if (!canSend()) return null;
            permit = admitted;
            return Object.freeze({ url, init });
          };
          const response = await sendOnce(Object.freeze({ signal, admitWire }));
          asked = true;
          const bytes = await readJumiaHistoryCatalogBody(response, url, {
            signal,
            open,
            maxDecodedBytes,
            permit,
          });
          return bytes && open()
            ? { kind: 'page' as const, bytes }
            : UNAVAILABLE;
        };
        try {
          arm(deadline);
          const result = await Promise.race([run(), interrupted.promise]);
          return open() ? result : UNAVAILABLE;
        } finally {
          clearTimeout(timer);
          timeout.abort();
          signal.removeEventListener('abort', stop);
        }
      } catch {
        return UNAVAILABLE;
      }
    };
  } catch {
    return unavailable;
  }
}
