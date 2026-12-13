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
  followUp: z.boolean().optional(),
  exampleFor: z.enum(['school', 'work', 'family']).optional(),
});
export type SantaLetterPlan = z.infer<typeof santaLetterPlan>;
