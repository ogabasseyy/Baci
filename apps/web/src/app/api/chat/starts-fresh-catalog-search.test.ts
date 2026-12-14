import { expect, it } from 'vitest';
import {
  catalogAlternativeSubject,
  startsFreshCatalogSearch,
} from './starts-fresh-catalog-search';

it.each([
  ['Show me a cheaper one', false],
  ['Recommend a cheaper one', false],
  ['Recommend a cheaper printer', true],
  ['Show me different options', false],
  ['What printers can I get?', true],
  ['Which projectors could we buy?', true],
  ['Do you carry printers?', true],
  ['Can you show me printers?', true],
  ['Could you find me printers?', true],
  ['Find me more laptops', true],
  ['How about printers?', true],
  ['Which other models can I get?', false],
  ['What else can I get?', false],
  ['Show me more options', false],
  ['Could you show me more choices?', false],
  ['Can you show me the second one?', false],
  ['Do you have it?', false],
  ['How about the second one?', false],
  ['What about 256 GB?', false],
  ['How about a cheaper one?', false],
])('identifies whether %s starts a new catalog search', (question, fresh) => {
  expect(startsFreshCatalogSearch(question)).toBe(fresh);
});

it('scopes a follow-up to the requested alternative only', () => {
  expect(
    catalogAlternativeSubject('What about purple 512GB? My old one had 64GB.')
  ).toBe('purple 512GB');
  expect(catalogAlternativeSubject('My old phone had 64GB.')).toBeUndefined();
});
