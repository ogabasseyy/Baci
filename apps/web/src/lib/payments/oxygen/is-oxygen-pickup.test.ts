import { expect, it } from 'vitest';
import { isOxygenPickup } from './is-oxygen-pickup';

it('distinguishes recognized collection methods from delivery and unknown modes', () => {
  expect(['pickup', 'pickup_station', 'airport'].every(isOxygenPickup)).toBe(
    true
  );
  expect(['door', 'unknown', null].some(isOxygenPickup)).toBe(false);
});
