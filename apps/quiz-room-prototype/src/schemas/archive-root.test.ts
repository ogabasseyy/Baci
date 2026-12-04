import { expect, it } from 'vitest';
import { archiveRootSchema } from './archive-root';

const root = { parts: 2, count: 33, lastHash: 'a'.repeat(64) };

it('accepts a root with rows fitting its part count', () => {
  expect(archiveRootSchema.parse(root)).toEqual(root);
});

it('rejects roots whose count cannot fit their parts', () => {
  expect(archiveRootSchema.safeParse({ ...root, count: 65 }).success).toBe(
    false
  );
});
