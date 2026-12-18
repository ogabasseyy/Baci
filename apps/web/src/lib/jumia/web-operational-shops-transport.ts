import 'server-only';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightText,
} from './jumia-preflight-bounded-json';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { projectJumiaOperationalShopScope } from './web-operational-shop-scope';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-sync-selection';

type CommonScope = Readonly<{
  environment: JumiaEnvironment;
  merchantId: string;
  integrationId: string;
  shopId: string;
  grantRevision: string;
}>;

export type JumiaOperationalShopScope = CommonScope &
  Readonly<
    | {
        connectionType: 'self_authorization';
        authorizationId: string;
        countryCode: string;
        marketplaceKey: string;
        familyId?: never;
      }
    | {
        connectionType: 'oauth';
        familyId: string;
        authorizationId?: never;
        countryCode?: never;
        marketplaceKey?: never;
      }
  >;

type PermissionIdentity = Readonly<{
  purpose: 'operational-shops';
  leaseId: string;
  scope: JumiaOperationalShopScope;
  expiresAt: number;
}>;

export type JumiaOperationalShopPermission = PermissionIdentity &
  Readonly<{
    /** Synchronous fence for this independently selected, current operation. */
    isCurrent: (identity: PermissionIdentity) => boolean;
  }>;

export type JumiaOperationalShopCredential = Readonly<{
  scope: JumiaOperationalShopScope;
  accessToken: string;
  tokenExpiresAt: number;
}>;

type ReadInput = Readonly<{
  permission: JumiaOperationalShopPermission;
  credential: JumiaOperationalShopCredential;
  signal: AbortSignal;
}>;

type Ports = Readonly<{
  reserve: typeof reserveJumiaRequestSlot;
  send: typeof sendJumiaSingleHttpsAttempt;
}>;

const defaults: Ports = Object.freeze({
  reserve: reserveJumiaRequestSlot,
  send: sendJumiaSingleHttpsAttempt,
});
const MAX_LOOKUP_MS = 10_000;
const MAX_REVISION = 9223372036854775807n;

function realId(value: unknown): value is string {
  return (
    isJumiaOrderUuid(value) &&
    value !== '00000000-0000-0000-0000-000000000000' &&
    value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
  );
}

function snapshotScope(scope: JumiaOperationalShopScope) {
  const {
    environment,
    merchantId,
    integrationId,
    shopId,
    grantRevision,
    connectionType,
    authorizationId,
    countryCode,
    marketplaceKey,
    familyId,
  } = scope;
  if (
    (environment !== 'staging' && environment !== 'production') ||
    ![merchantId, integrationId, shopId].every(realId) ||
    typeof grantRevision !== 'string' ||
    !/^[1-9][0-9]{0,18}$/u.test(grantRevision) ||
    BigInt(grantRevision) > MAX_REVISION
  )
    return null;
  const common = {
    environment,
    merchantId,
    integrationId,
    shopId,
    grantRevision,
  };
  if (connectionType === 'self_authorization') {
    if (
      !realId(authorizationId) ||
      familyId !== undefined ||
      typeof countryCode !== 'string' ||
      !/^[A-Z]{2}$/u.test(countryCode) ||
      !isBoundedJumiaStorageKey(marketplaceKey) ||
      ['default', 'oauth'].includes(marketplaceKey.toLowerCase())
    )
      return null;
    return Object.freeze({
      ...common,
      connectionType,
      authorizationId,
      countryCode,
      marketplaceKey,
    });
  }
  if (connectionType === 'oauth') {
    if (
      !realId(familyId) ||
      authorizationId !== undefined ||
      countryCode !== undefined ||
      marketplaceKey !== undefined
    )
      return null;
    return Object.freeze({ ...common, connectionType, familyId });
  }
  return null;
}

/** Observe only the independently server-selected shop and grant. The returned
 * evidence is not durable authority or proof that a multi-shop bearer can
 * route an unscoped stock mutation to a given product. Never pass request-
 * selected scope or reuse the provider's raw shop descriptors as authority. */
export async function readJumiaOperationalShops(
  { permission, credential, signal: callerSignal }: ReadInput,
  ports: Ports = defaults
) {
  const now = createJumiaDeadlineClock();
  const controller = new AbortController();
  const signal = AbortSignal.any([callerSignal, controller.signal]);
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const {
      purpose,
      leaseId,
      expiresAt: leaseExpiresAt,
      isCurrent,
    } = permission;
    const { tokenExpiresAt, accessToken } = credential;
    const { reserve, send } = ports;
    const scope = snapshotScope(permission.scope);
    const credentialScope = snapshotScope(credential.scope);
    if (
      purpose !== 'operational-shops' ||
      !realId(leaseId) ||
      !scope ||
      !credentialScope ||
      scope.connectionType !== credentialScope.connectionType ||
      Object.entries(scope).some(
        ([key, value]) =>
          credentialScope[key as keyof typeof credentialScope] !== value
      ) ||
      typeof isCurrent !== 'function' ||
      !Number.isSafeInteger(leaseExpiresAt) ||
      !Number.isSafeInteger(tokenExpiresAt) ||
      typeof accessToken !== 'string' ||
      accessToken.length > 8192 ||
      !/^[A-Za-z0-9._~+/-]+=*$/u.test(accessToken)
    )
      return null;

    const started = now();
    const expiresAt = Math.min(
      leaseExpiresAt,
      tokenExpiresAt,
      Math.floor(started + MAX_LOOKUP_MS)
    );
    const identity: PermissionIdentity = Object.freeze({
      purpose,
      leaseId,
      scope,
      expiresAt: leaseExpiresAt,
    });
    const remaining = () => {
      if (signal.aborted || now() >= expiresAt) return 0;
      try {
        if (isCurrent(identity) !== true || signal.aborted) return 0;
        return Math.max(0, expiresAt - now());
      } catch {
        return 0;
      }
    };
    const monotonicStart = performance.now();
    const budget = remaining();
    if (!Number.isFinite(monotonicStart) || !budget || signal.aborted)
      return null;

    const aborted = new Promise<null>((resolve) => {
      const stop = () => resolve(null);
      signal.addEventListener('abort', stop, { once: true });
      unsubscribe = () => signal.removeEventListener('abort', stop);
    });
    timer = setTimeout(() => controller.abort(), Math.ceil(budget));
    const url = `${getJumiaBaseUrl(scope.environment)}/shops`;
    const init: RequestInit = {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal,
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
    };
    if (!remaining()) return null;
    const permit = await Promise.race([
      reserve({
        deadline: monotonicStart + budget,
        signal,
        isCurrent: () => remaining() > 0,
      }),
      aborted,
    ]);
    // Nothing asynchronous is allowed between consuming quota and physical dispatch.
    if (!permit || !remaining() || permit.consume() !== true || !remaining())
      return null;
    const attempt = send(url, init).then((response) => {
      if (remaining()) return response;
      discardJumiaPreflightBody(response.body);
      return null;
    });
    const response = await Promise.race([attempt, aborted]);
    if (
      !response ||
      !remaining() ||
      response.status !== 200 ||
      response.redirected ||
      response.url !== url ||
      response.headers.has('content-range') ||
      response.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase() !== 'application/json'
    ) {
      discardJumiaPreflightBody(response?.body);
      return null;
    }
    const wire = await readBoundedJumiaPreflightText(
      response,
      signal,
      remaining
    );
    if (wire.kind !== 'read' || !remaining()) return null;
    const body = parseBoundedUniqueJumiaJson(wire.text);
    if (!body || !remaining()) return null;
    const evidence = projectJumiaOperationalShopScope(
      response.status,
      body.body,
      scope
    );
    if (!evidence || !remaining()) return null;
    const observedAt = Math.floor(now());
    if (signal.aborted || observedAt >= expiresAt) return null;
    return Object.freeze({
      leaseId,
      scope,
      ...evidence,
      observedAt,
      expiresAt,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    unsubscribe?.();
    controller.abort();
  }
}
