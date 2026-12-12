import { expect, it } from 'vitest';
import { callback } from './authorization.test-support';

const { parseBuilderCallback } = await import('./parse-builder-callback');

it('accepts a bounded broker code callback and rejects a foreign destination', () => {
  const approved = `${callback}?code=fixture&state=state`;
  expect(parseBuilderCallback(approved, 'approve')).toBe(approved);
  expect(
    parseBuilderCallback(
      'https://elsewhere.example/upstream/callback?code=fixture&state=state',
      'approve'
    )
  ).toBeNull();
});
