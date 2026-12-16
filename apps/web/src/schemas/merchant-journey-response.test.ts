import { expect, it } from 'vitest';
import { merchantJourneyResponse } from './merchant-journey-response';

it('rejects unpublished versions, arbitrary actions and unexpected guidance', () => {
  const value = {
    version: 1,
    location: 'one',
    actions: ['device_savings', 'instalments'],
  };
  expect(merchantJourneyResponse.parse(value)).toEqual(value);
  for (const change of [
    { version: 0 },
    { actions: ['transfer'] },
    { url: 'https://example.org' },
  ])
    expect(
      merchantJourneyResponse.safeParse({ ...value, ...change }).success
    ).toBe(false);
});
