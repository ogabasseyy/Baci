import { expect, it } from 'vitest';
import { archiveExclusionCapturePendingSchema } from './archive-exclusion-capture';

it('accepts the pending acknowledgement without treating it as a page', () => {
  expect(
    archiveExclusionCapturePendingSchema.safeParse({ pending: true }).success
  ).toBe(true);
  expect(
    archiveExclusionCapturePendingSchema.safeParse({ pending: false }).success
  ).toBe(false);
  expect(
    archiveExclusionCapturePendingSchema.safeParse({
      pending: true,
      nextCursor: null,
    }).success
  ).toBe(false);
});
