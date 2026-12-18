import { expect, it } from 'vitest';
import { isOxygenPickup } from './is-oxygen-pickup';

it('distinguishes recognized collection methods from delivery and unknown modes', () => {
  expect(isOxygenPickup('pickup', null)).toBe(true);
  expect(isOxygenPickup('pickup_station', null)).toBe(true);
  expect(isOxygenPickup('airport', 'pickup')).toBe(true);
  expect(isOxygenPickup('airport', 'delivery')).toBe(false);
  expect(isOxygenPickup('airport', null)).toBe(false);
  expect(isOxygenPickup('door', null)).toBe(false);
  expect(isOxygenPickup('unknown', null)).toBe(false);
  expect(isOxygenPickup(null, null)).toBe(false);
});
