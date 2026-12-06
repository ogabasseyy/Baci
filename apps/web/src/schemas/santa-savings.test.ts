import { expect, it } from 'vitest';
import { santaSavingsLetterSchema } from './santa-savings';

it('trims the letter and optional good deed and accepts their maximum lengths', () => {
  const letter = 'L'.repeat(1500);
  const goodDeed = 'G'.repeat(1000);
  expect(
    santaSavingsLetterSchema.parse({
      letter: ` ${letter} `,
      goodDeed: ` ${goodDeed} `,
    })
  ).toEqual({ letter, goodDeed });
  expect(santaSavingsLetterSchema.parse({ letter })).toEqual({ letter });
});

it('accepts 1500 and 1000 Unicode code points after trimming', () => {
  const letter = '🎁'.repeat(1500);
  const goodDeed = '🌟'.repeat(1000);
  expect(
    santaSavingsLetterSchema.parse({
      letter: ` ${letter} `,
      goodDeed: ` ${goodDeed} `,
    })
  ).toEqual({ letter, goodDeed });
});

it.each([
  { letter: ' \n ' },
  { letter: 'L'.repeat(1501) },
  { letter: '🎁'.repeat(1501) },
  { letter: 'Letter', goodDeed: ' ' },
  { letter: 'Letter', goodDeed: 'G'.repeat(1001) },
  { letter: 'Letter', goodDeed: '🌟'.repeat(1001) },
  { letter: 'Letter', decision: 'approved' },
])('rejects malformed or caller-owned verification data', (body) => {
  expect(santaSavingsLetterSchema.safeParse(body).success).toBe(false);
});
