import 'server-only';
import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { buildJumiaNativeOAuthOrderEffectProjection } from './web-order-native-oauth-effect-projection';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-native-oauth-selection';
import { parseJumiaOAuthOrderScope } from './web-order-oauth-scope';
import {
  type AttestJumiaOrderWindow,
  getJumiaOrderWindowOverflowReason,
  MAX_ORDER_LEASE_MEMBERS,
  pinJumiaOrderWindow,
  readJumiaOrderWindowReadyReceipt,
} from './web-order-sync-window';

type Window = Parameters<AttestJumiaOrderWindow>[0];
type Import = Parameters<typeof buildJumiaNativeOAuthOrderEffectProjection>[0];
type Carry = Omit<Import, 'member'> & {
  member: Import['member'] & Readonly<{ status: 'completed' }>;
};
type Finish = Readonly<{ leaseId: string; updatedBefore: string }>;

const MAX_MEMBERS = MAX_ORDER_LEASE_MEMBERS + 1;
const MAX_WINDOW_BYTES = 1_048_576;
const uuid = z.custom<string>(
  (id) => isJumiaOrderUuid(id) && !/^(?:0|-)+$|^(?:f|-)+$/u.test(id)
);
const key = z.custom<string>(isBoundedJumiaStorageKey);
const utcSecond = z.iso.datetime({ precision: 0 }).refine((value) => {
  const ms = Date.parse(value);
  return (
    Number.isFinite(ms) &&
    new Date(ms).toISOString().replace('.000Z', 'Z') === value
  );
});
const scopeShape = z.strictObject({
  merchantId: uuid,
  integrationId: uuid,
  shopId: uuid,
  authorizationId: z.null(),
  countryCode: z.null(),
  marketplaceKey: z.literal('oauth'),
  environment: z.enum(['staging', 'production']),
  oauthAuthority: z.unknown(),
});
const member = z.strictObject({
  orderId: key,
  countryCode: z.string().regex(/^[A-Z]{2}$/u),
  updatedAt: z.iso.datetime({ offset: true }).refine(isBoundedJumiaStorageKey),
  listingFingerprint: z.string().regex(/^v1:sha256:[0-9a-f]{64}$/u),
  totalItems: z.int().nonnegative(),
});
const windowShape = z.strictObject({
  leaseId: uuid,
  credentialVersion: z.string(),
  scope: z.unknown(),
  priorCursor: utcSecond,
  updatedAfter: utcSecond,
  updatedBefore: utcSecond,
  members: z.array(member).max(MAX_MEMBERS),
});
const frameInput = z.strictObject({
  scope: z.unknown(),
  leaseId: uuid,
  member: z.unknown(),
  order: z.unknown(),
  itemsSample: z.unknown(),
});
const importMember = member.extend({
  status: z.literal('pending').optional(),
});
const carriedMember = member.extend({ status: z.literal('completed') });
const canonical = z.strictObject({ canonicalId: uuid, jumiaOrderId: key });
const finishShape = z.strictObject({ leaseId: uuid, updatedBefore: utcSecond });
const held = z.strictObject({
  status: z.literal('held'),
  reason: z.enum(['manifest_limit', 'member_item_limit', 'item_budget']),
});

function unconfirmed(): never {
  throw new Error('Jumia native OAuth order transaction unconfirmed');
}

function own(value: object, name: string): unknown {
  const field = Object.getOwnPropertyDescriptor(value, name);
  if (!field?.enumerable || !Object.hasOwn(field, 'value')) unconfirmed();
  return field.value;
}

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    unconfirmed();
  const prototype: unknown = Object.getPrototypeOf(value);
  const names = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    names.length > 9
  )
    unconfirmed();
  return Object.fromEntries(
    names.map((name) => {
      if (typeof name !== 'string' || name === '__proto__' || name.length > 32)
        unconfirmed();
      return [name, own(value, name)];
    })
  );
}

// Bound the ready/request tree before copying or validating; never use getters
// or JSON.stringify's toJSON hook on a native envelope.
function jsonData(
  value: unknown,
  budget = { nodes: 8192 },
  level = 0
): unknown {
  if (--budget.nodes < 0 || level > 4) unconfirmed();
  if (
    value === null ||
    typeof value === 'boolean' ||
    (typeof value === 'string' && value.length <= 256) ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return value;
  if (Array.isArray(value)) {
    if (
      value.length > MAX_MEMBERS ||
      Reflect.ownKeys(value).length !== value.length + 1
    )
      unconfirmed();
    return Array.from({ length: value.length }, (_, i) =>
      jsonData(own(value, String(i)), budget, level + 1)
    );
  }
  return Object.fromEntries(
    Object.entries(fields(value)).map(([name, entry]) => [
      name,
      jsonData(entry, budget, level + 1),
    ])
  );
}

function oauthScope(value: unknown) {
  const scope = scopeShape.parse(jsonData(value));
  const oauthAuthority = parseJumiaOAuthOrderScope(scope.oauthAuthority);
  if (!oauthAuthority || oauthAuthority.shopId !== scope.shopId) unconfirmed();
  return Object.freeze({ ...scope, oauthAuthority });
}

function bindAttest(input: Window) {
  const parsed = windowShape.parse(jsonData(input));
  const scope = oauthScope(parsed.scope);
  const pinned = pinJumiaOrderWindow({ ...parsed, scope });
  if (
    !pinned ||
    scope.oauthAuthority.credentialVersion !== parsed.credentialVersion ||
    parsed.members.some(
      ({ countryCode }) =>
        !scope.oauthAuthority.orderCountries.some(
          (country) => country === countryCode
        )
    )
  )
    unconfirmed();
  const request = JSON.stringify(pinned);
  if (Buffer.byteLength(request, 'utf8') > MAX_WINDOW_BYTES) unconfirmed();
  const overflow = getJumiaOrderWindowOverflowReason(pinned);
  return {
    values: [request],
    read(value: unknown) {
      if (value === null) return null;
      const data = jsonData(value);
      if (overflow) {
        const receipt = held.parse(data);
        if (receipt.reason !== overflow) unconfirmed();
        return Object.freeze(receipt);
      }
      const ready = readJumiaOrderWindowReadyReceipt(pinned, data);
      if (!ready) unconfirmed();
      return Object.freeze({
        ...ready,
        members: Object.freeze(ready.members.map((row) => Object.freeze(row))),
      });
    },
  } as const;
}

function bindEffectFrame(input: Import, status: 'pending' | 'completed') {
  const raw = frameInput.parse(fields(input));
  const frame = buildJumiaNativeOAuthOrderEffectProjection({
    ...raw,
    scope: oauthScope(raw.scope),
    member: (status === 'completed' ? carriedMember : importMember).parse(
      jsonData(raw.member)
    ),
  });
  if (!frame) unconfirmed();
  return {
    orderId: frame.p_order,
    values: [
      frame.p_lease,
      frame.p_order,
      frame.p_listing,
      JSON.stringify(frame.p_projection),
      JSON.stringify(frame.p_items),
      JSON.stringify(frame.p_cache_frame),
      JSON.stringify(frame.p_effect_scope),
    ],
  } as const;
}

function bindImport(input: Import) {
  const { orderId, values } = bindEffectFrame(input, 'pending');
  return {
    values,
    read(value: unknown) {
      if (value === null) return null;
      const receipt = canonical.parse(fields(value));
      if (receipt.jumiaOrderId !== orderId) unconfirmed();
      return Object.freeze(receipt);
    },
  } as const;
}

function readBoolean(value: unknown) {
  return z.boolean().nullable().parse(value);
}

function bindCarriedCompletion(input: Carry) {
  const { values } = bindEffectFrame(input, 'completed');
  return { values, read: readBoolean } as const;
}

function bindFinish(input: Finish) {
  const { leaseId, updatedBefore } = finishShape.parse(fields(input));
  return {
    values: [leaseId, updatedBefore],
    read: readBoolean,
  } as const;
}

/** Prepare detached values and exact receipt readers; no session or SQL authority. */
export const nativeOAuthOrderEffectsBindings = Object.freeze({
  attest: bindAttest,
  importOrder: bindImport,
  recordCarriedCompletion: bindCarriedCompletion,
  finish: bindFinish,
});
