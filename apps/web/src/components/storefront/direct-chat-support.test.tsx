import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DirectChatSupport, useDirectChatSupport } from './direct-chat-support';

it('defaults to no direct support outside the provider', () => {
  const { result } = renderHook(useDirectChatSupport);
  expect(result.current).toBe(false);
});

it.each([
  false,
  true,
  'contact',
] as const)('exposes provider mode %s', (mode) => {
  const { result } = renderHook(useDirectChatSupport, {
    wrapper: ({ children }) => (
      <DirectChatSupport.Provider value={mode}>
        {children}
      </DirectChatSupport.Provider>
    ),
  });
  expect(result.current).toBe(mode);
});
