import { expect, it } from 'vitest';
import { identifiers } from './shopping-action-identifiers';

it('validates literal identifiers without choosing how to apply them', () => {
  const evidence = identifiers('Show me the grey iPhone 15 with 1 TB', []);
  expect(evidence.model('iphone 15')).toBe(true);
  expect(evidence.size(1024)).toBe(true);
  expect(evidence.finish('gray')).toBe(true);
  expect(evidence.model('iphone 11')).toBe(false);
  expect(evidence.size(512)).toBe(false);
  expect(evidence.finish('red')).toBe(false);
});
