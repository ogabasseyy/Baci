import { expect, it, vi } from 'vitest';
import { input } from './web-order-native-oauth-effects.test-helpers';
import { nativeOAuthOrderEffectsBindings } from './web-order-native-oauth-effects-bindings';

vi.mock('@/env', () => ({}));

it.each([
  ['manifest_limit', 1_001, 1],
  ['member_item_limit', 1, 129],
  ['item_budget', 80, 128],
] as const)('allows only the %s hold proven by the exact bounded request', (reason, count, totalItems) => {
  const { window, import: sample } = input();
  const members = Array.from({ length: count }, (_, i) => ({
    ...sample.member,
    orderId: `synthetic-${i}`,
    totalItems,
  }));
  const bound = nativeOAuthOrderEffectsBindings.attest({ ...window, members });
  const hold = { status: 'held', reason };
  expect(bound.read(hold)).toEqual(hold);
  expect(() => bound.read({ ...hold, reason: 'provider_error' })).toThrow();
  expect(() => bound.read({ ...hold, extra: 'synthetic field' })).toThrow();
  expect(bound.read(null)).toBeNull();
});
