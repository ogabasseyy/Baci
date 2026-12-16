import type { JsonLdGraphNode } from '@/lib/json-ld-types';

export interface StorefrontFaqItem {
  readonly question: string;
  readonly answer: string;
}

/** Build a schema.org FAQPage node from visible question/answer pairs. */
export function buildFaqPageNode(
  id: string,
  items: readonly StorefrontFaqItem[]
): JsonLdGraphNode {
  return {
    '@type': 'FAQPage',
    '@id': id,
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}
