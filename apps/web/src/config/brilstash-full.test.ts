import { expect, it } from 'vitest';
import {
  fullAttributes,
  fullCategories,
  fullFeedMaxAgeMs,
  fullInputMaxBytes,
} from './brilstash-full';

it('maps supported catalogue categories without guessing unknown labels', () => {
  expect(fullCategories.get('Smartphones')).toBe('Phones & Tablets');
  expect(fullCategories.get('Tablets')).toBe('Phones & Tablets');
  expect(fullCategories.get('Gaming Laptops')).toBe('Laptops & Computers');
  expect(fullCategories.has('Other')).toBe(false);
});

it('keeps selection attributes public and matches the SQL freshness window', () => {
  expect(fullAttributes).toEqual(
    expect.arrayContaining(['storage', 'color', 'keyboard', 'warranty'])
  );
  expect(new Set(fullAttributes).size).toBe(fullAttributes.length);
  expect(fullAttributes).not.toContain('internal');
  expect(fullFeedMaxAgeMs).toBe(26 * 60 * 60 * 1000);
  expect(fullInputMaxBytes).toBe(64 * 1024 * 1024);
});
