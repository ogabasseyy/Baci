import { describe, expect, it } from 'vitest';
import { buildQuizQuestionPrompt } from './gemma-question-prompt';

const base = {
  difficulty: 'standard' as const,
  merchantName: 'Ogabassey',
  questionCountPerTopic: 2,
  topics: ['Redmi Note 17 Pro Max 5G specs'],
};

function parse(input: Parameters<typeof buildQuizQuestionPrompt>[0]) {
  return JSON.parse(buildQuizQuestionPrompt(input)) as {
    instructions: string[];
    productContext?: { facts: Array<{ id: string; text: string }> };
    requiredJsonShape: { questions: Record<string, unknown>[] };
  };
}

describe('grounded quiz prompt', () => {
  const grounded = {
    ...base,
    productContext: {
      facts: [
        {
          id: 'f1',
          source: 'merchant_note' as const,
          text: 'The battery is 6500 mAh.',
        },
      ],
    },
  };

  it('passes facts to the model as productContext', () => {
    expect(parse(grounded).productContext?.facts).toEqual([
      expect.objectContaining({ id: 'f1', text: 'The battery is 6500 mAh.' }),
    ]);
  });

  it('disables the generic fallback and requires factIds when facts exist', () => {
    const { instructions, requiredJsonShape } = parse(grounded);
    const joined = instructions.join('\n');

    expect(joined).not.toContain('When context is absent or uncertain');
    expect(joined).toContain('ONLY source of truth');
    expect(joined).toContain('factIds');
    expect(requiredJsonShape.questions[0]).toHaveProperty('factIds');
  });

  it('keeps the generic fallback when only brand identity facts exist', () => {
    const { instructions } = parse({
      ...base,
      productContext: {
        facts: [{ id: 'f1', source: 'brand', text: 'The sponsor is Xiaomi.' }],
      },
    });
    expect(instructions.join('\n')).toContain(
      'When context is absent or uncertain'
    );
  });

  it('tells the model which batch part it is writing', () => {
    expect(
      parse({ ...base, batch: { part: 2, parts: 3 } }).instructions.join('\n')
    ).toContain('part 2 of 3');
  });
});
