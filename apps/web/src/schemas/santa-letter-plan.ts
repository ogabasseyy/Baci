import z from 'zod';

export const santaLetterPlan = z.strictObject({
  language: z.enum(['en', 'pcm']),
  topic: z.enum([
    'join',
    'writing',
    'example',
    'savings',
    'timing',
    'wish',
    'draft',
    'privacy',
  ]),
  reply: z.string().trim().min(1).max(500),
});
export type SantaLetterPlan = z.infer<typeof santaLetterPlan>;
