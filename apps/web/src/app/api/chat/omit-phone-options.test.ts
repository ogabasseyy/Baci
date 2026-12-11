import { expect, it } from 'vitest';
import { omitPhoneOptions } from './omit-phone-options';

it('keeps the selection language while omitting normalized options', () => {
  const text = omitPhoneOptions('I want a pre-owned black 256 gigabyte phone');
  expect(text.replace(/\s+/g, ' ').trim()).toBe('I want a phone');
});
