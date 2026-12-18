import 'server-only';
import { z } from 'zod';
import { nativeOAuthOrderEffectsBindings as effects } from './web-order-native-oauth-effects-bindings';
import {
  isJumiaOrderUuid,
  parseJumiaNativeOAuthOrderSelection,
} from './web-order-native-oauth-selection';
import {
  MAX_ITEMS_PER_ORDER,
  MAX_ORDER_LEASE_ITEMS,
  MAX_ORDER_LEASE_MEMBERS,
} from './web-order-sync-window';

const uuid = z.custom<string>(
  (value) =>
    isJumiaOrderUuid(value) &&
    value !== '00000000-0000-0000-0000-000000000000' &&
    value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
);
const retainedScope = z.strictObject({
  merchantId: uuid,
  integrationId: uuid,
  shopId: uuid,
  environment: z.enum(['staging', 'production']),
  connectionType: z.literal('oauth'),
  familyId: uuid,
  grantRevision: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/u)
    .refine((value) => value.length < 19 || value <= '9223372036854775807'),
});
const scopeKeys = Object.keys(retainedScope.shape);
const manifestLimits = z.object({
  members: z
    .array(z.object({ totalItems: z.int().min(1).max(MAX_ITEMS_PER_ORDER) }))
    .max(MAX_ORDER_LEASE_MEMBERS),
});

function invalid(): never {
  throw Error('Invalid native OAuth order recovery binding');
}

function snapshotScope(input: unknown) {
  if (!input || typeof input !== 'object') invalid();
  const prototype: unknown = Object.getPrototypeOf(input);
  if (
    (prototype !== null && prototype !== Object.prototype) ||
    Reflect.ownKeys(input).length !== scopeKeys.length
  )
    invalid();
  return retainedScope.parse(
    Object.fromEntries(
      scopeKeys.map((key) => {
        const field = Object.getOwnPropertyDescriptor(input, key);
        if (!field?.enumerable || !Object.hasOwn(field, 'value')) invalid();
        return [key, field.value];
      })
    )
  );
}

function bindRetainedSelection(input: Readonly<z.input<typeof retainedScope>>) {
  const scope = snapshotScope(input);
  return {
    values: [JSON.stringify(scope)],
    read(value: unknown) {
      if (value === null) return null;
      const selection = parseJumiaNativeOAuthOrderSelection(value);
      if (
        !selection ||
        selection.windowId !== selection.leaseId ||
        selection.row.merchant_id !== scope.merchantId ||
        selection.row.id !== scope.integrationId ||
        selection.row.shop_id !== scope.shopId ||
        selection.environment !== scope.environment ||
        selection.oauthAuthority.familyId !== scope.familyId ||
        selection.credentialVersion !== scope.grantRevision
      )
        invalid();
      return selection;
    },
  } as const;
}

function bindVerifiedReadBack(window: Parameters<typeof effects.attest>[0]) {
  const bound = effects.attest(window);
  // Readback has no overflow/held-marker path. Inspect only the already-pinned
  // encoded snapshot, never caller-owned values a second time.
  const { members } = manifestLimits.parse(JSON.parse(bound.values[0]));
  if (
    members.reduce((sum, { totalItems }) => sum + totalItems, 0) >
    MAX_ORDER_LEASE_ITEMS
  )
    invalid();
  return {
    values: bound.values,
    read(value: unknown) {
      const receipt = bound.read(value);
      if (receipt?.status === 'held') invalid();
      return receipt;
    },
  };
}

/** The recovery commands consume only the same exact current native scope and
 * manifest. This companion binds data; it never acquires or queries a session. */
export const nativeOAuthOrderEffectsRecoveryBindings = Object.freeze({
  readRetainedSelection: bindRetainedSelection,
  readBackVerifiedManifest: bindVerifiedReadBack,
});
