import { verifiedSourcesSchema } from './shopping-reply-verified-sources';

it('accepts the sources for a two-product comparison', () => {
  expect(
    verifiedSourcesSchema.safeParse([
      'https://support.apple.com/111831',
      'https://www.samsung.com/',
    ]).success
  ).toBe(true);
});

it.each([
  { value: [] },
  { value: [null] },
  { value: ['x'.repeat(241)] },
  { value: ['one', 'two', 'three'] },
])('rejects invalid source metadata (%j)', ({ value }) =>
  expect(verifiedSourcesSchema.safeParse(value).success).toBe(false));
