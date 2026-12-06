import { expect, it } from 'vitest';
import { interruptsPhoneShoppingHistory } from './interrupts-phone-shopping-history';

it('keeps a warranty question in product history but stops at unrelated support', () => {
  expect(interruptsPhoneShoppingHistory('What warranty does it have?')).toBe(
    false
  );
  expect(interruptsPhoneShoppingHistory('Tell me a joke.')).toBe(true);
});
