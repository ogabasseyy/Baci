import { expect, it } from 'vitest';
import { phoneOptionWords } from './phone-option-words';

it('normalizes spelling, casing and punctuation while keeping word boundaries', () => {
  expect(phoneOptionWords(' “Storm-Grey”, 128GB! ')).toBe(' storm gray 128gb ');
  expect(phoneOptionWords('Blueberry')).not.toContain(phoneOptionWords('blue'));
});
