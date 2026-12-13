import { expect, it } from 'vitest';
import { santaEmailAttribution } from './santa-email-attribution';

it('only forwards the four Santa parameters from known campaign batches', () => {
  const source = {
    utm_source: 'ogabassey',
    utm_medium: 'email',
    utm_campaign: 'santa_2026',
    utm_content: '1a_02c0b105',
  };
  expect(santaEmailAttribution({ ...source, token: 'secret' })).toEqual(source);
  expect(
    santaEmailAttribution({ ...source, utm_content: '1a_00000000' })
  ).toBeUndefined();
  expect(
    santaEmailAttribution({ ...source, utm_campaign: ['santa_2026'] })
  ).toBeUndefined();
});
