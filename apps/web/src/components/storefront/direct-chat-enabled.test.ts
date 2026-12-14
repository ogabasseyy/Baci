import { afterEach, expect, it, vi } from 'vitest';
import { directChatEnabled } from './direct-chat-enabled';

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  undefined,
  'false',
  '1',
  'TRUE',
])('keeps the pilot off for %s', (flag) => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', flag);
  expect(directChatEnabled('ogabassey')).toBe(false);
});

it('only enables the named storefront with the explicit flag', () => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  expect(directChatEnabled('ogabassey')).toBe(true);
  expect(directChatEnabled('other')).toBe(false);
  expect(directChatEnabled()).toBe(false);
});
