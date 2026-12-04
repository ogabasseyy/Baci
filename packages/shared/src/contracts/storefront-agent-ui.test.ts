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
