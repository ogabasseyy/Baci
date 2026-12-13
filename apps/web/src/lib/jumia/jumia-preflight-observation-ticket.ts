import { Buffer } from 'node:buffer';
import { types } from 'node:util';

const ORIGINS = {
  staging: 'https://vendor-api-staging.jumia.com',
  production: 'https://vendor-api.jumia.com',
} as const;

const MAX_IDENTITY_BYTES = 256;
const MAX_GRANT_REVISION = '9223372036854775807';
const TICKET_DURATION_MICROS = 30_000_000n;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const UTC_TIMESTAMP =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,6}))?(?:\+00:00|Z)$/;

const TICKET_FIELDS = [
  'observationId',
  'kind',
  'scope',
  'openedAt',
  'expiresAt',
  'grantRevision',
] as const;

const COMMON_SCOPE_FIELDS = [
  'integrationId',
  'merchantId',
  'authorizationId',
  'environment',
  'origin',
  'shopId',
  'businessClientCode',
  'countryCode',
] as const;

const PROOF_SCOPE_FIELDS = [
  ...COMMON_SCOPE_FIELDS,
  'batchId',
  'epochId',
  'requestFingerprint',
  'sourceDigest',
] as const;

type Environment = keyof typeof ORIGINS;
type CommonScope = Readonly<{
  integrationId: string;
  merchantId: string;
  authorizationId: string;
  environment: Environment;
  origin: (typeof ORIGINS)[Environment];
  shopId: string;
  businessClientCode: string;
  countryCode: 'NG';
}>;
type ProofScope = CommonScope &
  Readonly<{
    batchId: string;
    epochId: string;
    requestFingerprint: string;
    sourceDigest: string;
  }>;
type CommonTicket = Readonly<{
  observationId: string;
  openedAt: string;
  expiresAt: string;
  grantRevision: string;
}>;

export type JumiaPreflightObservationTicket = CommonTicket &
  (
    | Readonly<{ kind: 'enrollment'; scope: CommonScope }>
    | Readonly<{ kind: 'accepted-proof'; scope: ProofScope }>
  );

function hasExactJsonFields<Key extends string>(
  value: unknown,
  fields: readonly Key[]
): value is Record<Key, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    types.isProxy(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    return false;
  }
  return fields.every((field) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    return (
      descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value')
    );
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && UUID.test(value);
}

function isSha256(value: unknown): value is string {
  return typeof value === 'string' && value.length === 64 && SHA256.test(value);
}

function isExactIdentity(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_IDENTITY_BYTES &&
    value.trim().length > 0 &&
    !value.includes('\0') &&
    Buffer.byteLength(value) <= MAX_IDENTITY_BYTES &&
    Buffer.from(value).toString() === value
  );
}

function isGrantRevision(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_GRANT_REVISION.length ||
    value[0] === '0' ||
    /[^0-9]/.test(value)
  ) {
    return false;
  }
  return (
    value.length < MAX_GRANT_REVISION.length || value <= MAX_GRANT_REVISION
  );
}

function utcMicroseconds(value: string): bigint | null {
  if (value.length < 20 || value.length > 32) return null;
  const match = UTC_TIMESTAMP.exec(value);
  const seconds = match?.[1];
  if (match?.[0] !== value || !seconds || seconds.startsWith('0000'))
    return null;

  // Validate the calendar at whole seconds, then restore PostgreSQL's exact
  // fraction rather than letting Date silently truncate it to milliseconds.
  const date = new Date(`${seconds}Z`);
  const milliseconds = date.getTime();
  if (
    !Number.isFinite(milliseconds) ||
    date.toISOString().slice(0, 19) !== seconds
  ) {
    return null;
  }
  return BigInt(milliseconds) * 1000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

function parseCommonScope(
  scope: Record<(typeof COMMON_SCOPE_FIELDS)[number], unknown>
): CommonScope | null {
  const {
    integrationId,
    merchantId,
    authorizationId,
    environment,
    origin,
    shopId,
    businessClientCode,
    countryCode,
  } = scope;
  if (
    !isUuid(integrationId) ||
    !isUuid(merchantId) ||
    !isUuid(authorizationId) ||
    (environment !== 'staging' && environment !== 'production') ||
    origin !== ORIGINS[environment] ||
    !isExactIdentity(shopId) ||
    !isExactIdentity(businessClientCode) ||
    countryCode !== 'NG'
  ) {
    return null;
  }
  return {
    integrationId,
    merchantId,
    authorizationId,
    environment,
    origin: ORIGINS[environment],
    shopId,
    businessClientCode,
    countryCode,
  };
}

/** Pins the SQL observation ticket. This does not check liveness or grant authority. */
export function parseJumiaPreflightObservationTicket(
  value: unknown
): JumiaPreflightObservationTicket | null {
  if (!hasExactJsonFields(value, TICKET_FIELDS)) return null;
  const { observationId, kind, scope, openedAt, expiresAt, grantRevision } =
    value;
  if (
    !isUuid(observationId) ||
    (kind !== 'enrollment' && kind !== 'accepted-proof') ||
    typeof openedAt !== 'string' ||
    typeof expiresAt !== 'string' ||
    !isGrantRevision(grantRevision)
  ) {
    return null;
  }
  const opened = utcMicroseconds(openedAt);
  const expires = utcMicroseconds(expiresAt);
  if (
    opened === null ||
    expires === null ||
    expires - opened !== TICKET_DURATION_MICROS
  ) {
    return null;
  }

  const common = { observationId, openedAt, expiresAt, grantRevision };
  if (kind === 'enrollment') {
    if (!hasExactJsonFields(scope, COMMON_SCOPE_FIELDS)) return null;
    const commonScope = parseCommonScope(scope);
    return commonScope
      ? Object.freeze({ ...common, kind, scope: Object.freeze(commonScope) })
      : null;
  }

  if (!hasExactJsonFields(scope, PROOF_SCOPE_FIELDS)) return null;
  const commonScope = parseCommonScope(scope);
  const { batchId, epochId, requestFingerprint, sourceDigest } = scope;
  if (
    !commonScope ||
    !isUuid(batchId) ||
    !isUuid(epochId) ||
    !isSha256(requestFingerprint) ||
    !isSha256(sourceDigest)
  ) {
    return null;
  }
  return Object.freeze({
    ...common,
    kind,
    scope: Object.freeze({
      ...commonScope,
      batchId,
      epochId,
      requestFingerprint,
      sourceDigest,
    }),
  });
}
