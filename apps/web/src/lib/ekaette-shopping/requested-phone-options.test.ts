import { expect, it } from 'vitest';
import { requestedPhoneOptions } from './requested-phone-options';

it('distinguishes a complete option request from part of a longer turn', () => {
  const longer = 'What about blue 256GB? I need it unlocked.';
  expect(requestedPhoneOptions(longer)).toMatchObject({
    colors: ['blue'],
    storage: [256],
  });
  expect(requestedPhoneOptions(longer, true)).toBeUndefined();
  expect(
    requestedPhoneOptions('What about 256GB in blue?', true)
  ).toMatchObject({ colors: ['blue'], storage: [256] });
});

it('rejects incidental colours in an advice question', () => {
  expect(requestedPhoneOptions('What about red flags?')).toBeUndefined();
});
it('does not mistake a repeated finish for the endpoint of the first request', () => {
  expect(
    requestedPhoneOptions('What about blue? I want 512GB in blue.', true)
  ).toBeUndefined();
  expect(
    requestedPhoneOptions('Can I get blue? I want 512GB in blue?', true)
  ).toBeUndefined();
});
