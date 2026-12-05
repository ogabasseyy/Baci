import { expect, it } from 'vitest';
import { hasInheritedPhoneSelectionConstraint } from './has-inherited-phone-selection-constraint';

const previous = 'Compare an unlocked iPhone 16 with Galaxy S22 Ultra';

it.each([
  ['How much is the first one?', 'iphone 16', true],
  ['How much is the second one?', 'galaxy s22 ultra', false],
  ['How much is iPhone 16?', 'iphone 16', false],
] as const)('checks the relevant prior configuration for %s', (latest, model, expected) => {
  expect(
    hasInheritedPhoneSelectionConstraint(latest, [previous], model, 0)
  ).toBe(expected);
});
