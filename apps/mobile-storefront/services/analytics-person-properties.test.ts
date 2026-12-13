import { sanitizeAnalyticsPersonProperties } from './analytics-person-properties';

it('accepts an absent profile', () => {
  expect(sanitizeAnalyticsPersonProperties(undefined)).toEqual({});
});

it('drops entire attributes containing filtered text, nested arrays or objects', () => {
  expect(
    sanitizeAnalyticsPersonProperties({
      email: 'buyer@example.com',
      note: 'Contact buyer@example.com',
      history: ['safe', { nested: { phone: '08000000000' } }],
      profile: { notes: ['Contact buyer@example.com'] },
      active: true,
      preferences: { language: 'en' },
    })
  ).toEqual({ active: true, preferences: { language: 'en' } });
});
