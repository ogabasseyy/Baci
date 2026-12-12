import { describe, expect, it } from 'vitest';
import { buildQuizFacts, splitAtomicFacts } from './quiz-generation-facts';

describe('buildQuizFacts', () => {
  it('numbers merchant notes first, then brand and catalog facts', () => {
    const facts = buildQuizFacts({
      catalogProducts: [
        {
          description:
            'Has a 6.8 inch AMOLED display. It ships with a 6500 mAh battery.',
          name: 'Redmi Note 17 Pro Max 5G',
        },
      ],
      prizeName: 'Redmi Note 17 Pro Max 5G',
      sponsorName: 'Xiaomi',
      studyNotes: ['The camera is 200 MP.'],
    });

    expect(facts.map((fact) => fact.id)).toEqual(
      facts.map((_, index) => `f${index + 1}`)
    );
    expect(facts[0]).toMatchObject({
      source: 'merchant_note',
      text: 'The camera is 200 MP.',
    });
    expect(facts.map((fact) => fact.text)).toEqual(
      expect.arrayContaining([
        'Redmi Note 17 Pro Max 5G: Has a 6.8 inch AMOLED display.',
        'Redmi Note 17 Pro Max 5G: It ships with a 6500 mAh battery.',
        'The sponsor is Xiaomi.',
      ])
    );
  });

  it('deduplicates, strips html, and ignores blank input', () => {
    const facts = buildQuizFacts({
      catalogProducts: [
        { description: '<p>Fast charging at 120W wattage.</p>', name: null },
      ],
      sponsorTagline: '  ',
      studyNotes: ['Same note.', 'same note.', '   '],
    });

    expect(facts.map((fact) => fact.text)).toEqual([
      'Same note.',
      'Fast charging at 120W wattage.',
    ]);
  });

  it('returns no facts for empty input', () => {
    expect(buildQuizFacts({})).toEqual([]);
  });

  it('keeps each catalog sentence attributed to its own product', () => {
    const texts = buildQuizFacts({
      catalogProducts: [
        { description: 'It has a 5000 mAh battery.', name: 'Phone A' },
        { description: 'It has a 6000 mAh battery.', name: 'Phone B' },
      ],
    }).map((fact) => fact.text);

    expect(texts).toEqual([
      'Phone A: It has a 5000 mAh battery.',
      'Phone B: It has a 6000 mAh battery.',
    ]);
  });

  it('treats the sponsor product name as identity-only brand context', () => {
    const facts = buildQuizFacts({ sponsorProductName: 'Phone A' });
    expect(facts).toHaveLength(1);
    expect(facts[0]?.source).toBe('brand');
  });

  it('splits a spec-heavy description into atomic facts', () => {
    const texts = buildQuizFacts({
      catalogProducts: [
        {
          description:
            '6.8 inch AMOLED display, 120Hz refresh rate, 6500 mAh battery; UFS 4.1 storage. 32 MP front camera',
          name: 'Phone A',
        },
      ],
    }).map((fact) => fact.text);

    expect(texts).toEqual([
      'Phone A: 6.8 inch AMOLED display.',
      'Phone A: 120Hz refresh rate.',
      'Phone A: 6500 mAh battery.',
      'Phone A: UFS 4.1 storage.',
      'Phone A: 32 MP front camera.',
    ]);
  });

  it('splits bullet lists and keeps short prose clauses whole', () => {
    const facts = splitAtomicFacts(
      'Fast, light design\n- 8 GB LPDDR5X RAM\n- 256 GB storage'
    );
    expect(facts).toEqual([
      'Fast, light design',
      '8 GB LPDDR5X RAM',
      '256 GB storage',
    ]);
  });

  it('keeps prose lists with a shared negative qualifier intact', () => {
    const facts = splitAtomicFacts(
      'This phone is not compatible with chargers, cables, or adapters.'
    );
    expect(facts).toEqual([
      'This phone is not compatible with chargers, cables, or adapters',
    ]);
  });
});
