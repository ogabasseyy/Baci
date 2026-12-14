import { expect, it } from 'vitest';
import { catalogAlternativeSubject } from './catalog-alternative-subject';

it('scopes a follow-up to the requested alternative only', () => {
  expect(
    catalogAlternativeSubject('What about purple 512GB? My old one had 64GB.')
  ).toBe('purple 512GB');
  expect(catalogAlternativeSubject('My old phone had 64GB.')).toBeUndefined();
});

it('preserves a capacity-first alternative without pulling in a later question', () => {
  expect(
    catalogAlternativeSubject('How about 256GB in blue? Any red flags?')
  ).toBe('256GB in blue');
});
