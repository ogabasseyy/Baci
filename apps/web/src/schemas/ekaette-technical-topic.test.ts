import { expect, it } from 'vitest';
import { technicalTopic } from './ekaette-technical-topic';

it('accepts closed research topics and rejects free-form questions', () => {
  for (const value of [
    'nfc',
    'usb_c',
    'wifi',
    'wireless_charging',
    'bluetooth',
    'fast_charging',
    'cellular_5g',
  ])
    expect(technicalTopic.parse(value)).toBe(value);
  for (const value of [null, 'Which phone should I buy?', {}, ''])
    expect(technicalTopic.safeParse(value).success).toBe(false);
});
