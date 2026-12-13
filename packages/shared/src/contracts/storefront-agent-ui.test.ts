import { expect, it } from 'vitest';
import { storefrontAgentUiContract } from './storefront-agent-ui';

it('accepts verified text-only replies and rejects unsupported versions', () => {
  const reply = { text: 'iPhone 11 is in stock.', version: 1, events: [] };
  expect(
    storefrontAgentUiContract.responseSchema.safeParse(reply).success
  ).toBe(true);
  expect(
    storefrontAgentUiContract.responseSchema.safeParse({ ...reply, version: 2 })
      .success
  ).toBe(false);
});

it('rejects messages containing events outside the storefront UI allowlist', () => {
  expect(
    storefrontAgentUiContract.responseSchema.safeParse({
      text: 'Reply',
      version: 1,
      events: [{ type: 'open_payment' }],
    }).success
  ).toBe(false);
});

it.each([
  ['https://example.com/phone.png', true],
  ['http://example.com/legacy.png', true],
  ['ftp://example.com/phone.png', false],
  ['not a URL', false],
])('validates the product thumbnail URL %s without throwing', (imageUrl, accepted) => {
  expect(
    storefrontAgentUiContract.productSchema.shape.imageUrl.safeParse(imageUrl)
      .success
  ).toBe(accepted);
});

it('keeps native Santa invitations compatible across separate app and API releases', () => {
  expect(storefrontAgentUiContract).toMatchObject({
    santaLetterHeader: 'x-baci-santa-letter',
    actionHeader: 'x-baci-chat-action',
    writeSantaLetter: 'write_santa_letter',
  });
});
