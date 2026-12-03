import { expect, it } from 'vitest';
import { merchantScheduleSlugSchema } from './merchant-schedule-slug';

it('normalizes configured slugs and rejects unqueryable aliases', () => {
  expect(merchantScheduleSlugSchema.parse(' My-Store ')).toBe('my-store');
  for (const invalid of ['a/b', 'a b', '-bad', '', 'x'.repeat(65)])
    expect(merchantScheduleSlugSchema.safeParse(invalid).success).toBe(false);
});
