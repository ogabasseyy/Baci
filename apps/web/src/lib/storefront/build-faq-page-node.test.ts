import { describe, expect, it } from 'vitest';
import { buildFaqPageNode } from './build-faq-page-node';

describe('buildFaqPageNode', () => {
  it('builds a schema.org FAQPage node from visible question/answer items', () => {
    expect(
      buildFaqPageNode('https://ogabassey.com/swap#faq', [
        { question: 'Q?', answer: 'A.' },
      ])
    ).toEqual({
      '@type': 'FAQPage',
      '@id': 'https://ogabassey.com/swap#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Q?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'A.',
          },
        },
      ],
    });
  });
});
