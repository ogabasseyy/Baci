import { expect, it } from 'vitest';
import { NEW_PHONE_CONDITION } from './new-phone-condition-pattern';

it.each([
  ['new iPhone 15', true],
  ['brand-new iPhone 15', true],
  ['new camera features', false],
  ['brand new processor', false],
])('treats %s as a condition only when it describes the item', (text, isCondition) => {
  expect(Array.from(text.matchAll(NEW_PHONE_CONDITION)).length > 0).toBe(
    isCondition
  );
});
