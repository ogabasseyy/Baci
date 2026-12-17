import { expect, it } from 'vitest';
import {
  hasNegatedPhoneSelection,
  negatedPhoneSelections,
} from './has-negated-phone-selection';

it.each([
  ['I want no used iPhone 15', true],
  ['I prefer 256 GB, not 128 GB', true],
  ['I don’t like colors: red or blue', true],
  ["I don't want an iPhone 15 in red", true],
  ['Avoid the Samsung Galaxy S22 Ultra with 128 GB', true],
  ['Show me an iPhone 15 in anything but red', true],
  ['An iPhone 15 in any condition other than used', true],
  ['I never want a red iPhone 15', true],
  ['I hate used iPhone 15s', true],
  ['I dislike iPhone 15 in blue', true],
  ['I never bought a red iPhone 15', false],
  ["I don't want an iPhone 15, show me a Galaxy S22 in blue", false],
  ['Is the iPhone 15 not in stock?', false],
  ['Does the iPhone 15 have no new camera features?', false],
  ['No problem, show me a used iPhone', false],
])('detects an explicit exclusion in %s', (text, excluded) => {
  expect(hasNegatedPhoneSelection(text)).toBe(excluded);
});

it.each([
  'like-new',
  'like new',
  'pre-owned',
  'second hand',
  'brand new',
  'open box',
])('keeps the full excluded condition %s', (label) => {
  expect(
    negatedPhoneSelections(`I don't want ${label}`).map((match) => match[0])
  ).toEqual([label]);
});
