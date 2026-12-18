import { shoppingReplyEnvelope } from './shopping-reply-envelope';

it('recovers valid text even when event metadata uses an unknown version', () => {
  expect(
    shoppingReplyEnvelope.safeParse({
      text: 'Readable reply',
      version: 2,
      events: [{ type: 'future' }],
    }).success
  ).toBe(true);
});

it.each([
  null,
  '',
  42,
  ' '.repeat(15),
])('rejects a reply without usable text: %s', (text) => {
  expect(
    shoppingReplyEnvelope.safeParse({ text, events: [], version: 1 }).success
  ).toBe(false);
});
