import { expect, it } from 'vitest';
import { isIndependentTopic } from './is-ogabassey-independent-topic';

it.each([
  ['Please tell me a joke!', true],
  ['What can I do to relax?', true],
  ['What about the camera?', false],
  ['Tell me a story about my order', false],
])('classifies an independent topic in %s', (content, expected) => {
  expect(isIndependentTopic(content)).toBe(expected);
});
