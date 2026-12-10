import { describe, expect, it } from 'vitest';
import { buildQuizFacts } from './quiz-generation-facts';

describe('buildQuizFacts', () => {
  it('numbers merchant notes first, then brand and catalog facts', () => {
    const facts = buildQuizFacts({
      catalogDescription:
        'Redmi Note 17 Pro Max 5G has a 6.8 inch AMOLED display. It ships with a 6500 mAh battery.',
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
        'Redmi Note 17 Pro Max 5G has a 6.8 inch AMOLED display.',
        'It ships with a 6500 mAh battery.',
        'The sponsor is Xiaomi.',
      ])
    );
  });

  it('deduplicates, strips html, and ignores blank input', () => {
    const facts = buildQuizFacts({
      catalogDescription: '<p>Fast charging at 120W wattage.</p>',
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
});
