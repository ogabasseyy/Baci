import { expect, it } from 'vitest';
import { offline } from './relay-offline';

it('keeps the offline response private and free of upstream details', async () => {
  const response = offline();
  expect(response.status).toBe(503);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual({
    error: 'Private preview is offline.',
  });
});
