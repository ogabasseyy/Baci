import { expect, it } from 'vitest';
import { readBatteryHealthIntent } from './read-battery-health-intent';

it.each([
  ['What is battery health on the iPhone 15?', 'question'],
  ['What does a battery health of 90% mean?', 'question'],
  ['What is wrong with a battery health of 85%?', 'question'],
  ['Find a used iPhone with at least 90% battery health.', 'requirement'],
  ['iPhone 15 with at least 90% battery health', 'requirement'],
  ['What is wrong with an iPhone 15 with 85% battery health?', 'question'],
  ['I want an iPhone with good battery health', 'requirement'],
  ['Can you find a phone with battery health above 90%?', 'requirement'],
  ['It must have battery health above 90%', 'requirement'],
  ['That one has to have at least 90% battery health', 'requirement'],
  ['The second phone must have 90% battery health', 'requirement'],
  ['Does it have to have 90% battery health to work?', 'question'],
  ['Must it have battery health above 90% to work?', 'question'],
  ['Must have battery health above 90%', 'requirement'],
  ['Battery health must be above 90%', 'requirement'],
  ['Its battery health needs to be above 90%', 'requirement'],
  ['Can you check whether battery health has to be above 90%?', 'question'],
  ['How long does the battery last?', undefined],
])('separates a battery health question from a purchase requirement in %s', (text, intent) => {
  expect(readBatteryHealthIntent(text)).toBe(intent);
});
