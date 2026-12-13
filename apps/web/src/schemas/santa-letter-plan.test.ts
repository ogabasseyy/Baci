import { expect, it } from 'vitest';
import { santaLetterPlan } from './santa-letter-plan';

const plan = { language: 'en', topic: 'wish', reply: 'Yes' };
it.each([
  'join',
  'writing',
  'example',
  'savings',
  'timing',
  'wish',
  'draft',
  'privacy',
])('accepts %s in either supported language and trims the reply', (topic) => {
  for (const language of ['en', 'pcm']) {
    const value = { language, topic, reply: '  A  ' };
    expect(santaLetterPlan.parse(value)).toEqual({ ...value, reply: 'A' });
  }
});
it('accepts a 500-character answer', () => {
  expect(
    santaLetterPlan.safeParse({ ...plan, reply: 'a'.repeat(500) }).success
  ).toBe(true);
});
it.each([
  { language: 'fr' },
  { topic: 'order' },
  { reply: ' ' },
  { reply: 4 },
  { reply: undefined },
  { reply: 'a'.repeat(501) },
  { action: 'send' },
])('rejects invalid values and undeclared actions %#', (patch) => {
  expect(santaLetterPlan.safeParse({ ...plan, ...patch }).success).toBe(false);
});
