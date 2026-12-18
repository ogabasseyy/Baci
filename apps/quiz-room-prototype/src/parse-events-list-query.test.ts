import { expect, it } from 'vitest';
import { parseEventsListQuery } from './parse-events-list-query';

it('validates merchantId/merchantSlug and normalizes pagination bounds', () => {
  expect(
    parseEventsListQuery(
      new URL(
        'https://edge.test/api/quiz/events?merchantSlug=Ogabassey&limit=250&offset=-1'
      )
    )
  ).toEqual({
    stubKey: 'events-snapshot:slug:ogabassey',
    limit: 100,
    offset: 0,
  });

  expect(() =>
    parseEventsListQuery(new URL('https://edge.test/api/quiz/events'))
  ).toThrow(/required/);
  expect(() =>
    parseEventsListQuery(
      new URL('https://edge.test/api/quiz/events?merchantId=bad-uuid')
    )
  ).toThrow(/valid UUID/);
});
