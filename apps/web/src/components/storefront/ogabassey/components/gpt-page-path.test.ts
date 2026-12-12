// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import {
  getGoogleAdManagerPath,
  registerTargetingRefresh,
  setGoogleAdManagerPath,
} from './gpt-page-path';

it('retains the route before GPT starts and refreshes targeting after navigation', () => {
  expect(getGoogleAdManagerPath()).toBe('/');
  setGoogleAdManagerPath('/audio');
  expect(getGoogleAdManagerPath()).toBe('/audio');
  const refresh = vi.fn(getGoogleAdManagerPath);
  registerTargetingRefresh(refresh);
  setGoogleAdManagerPath('/gaming');
  expect(refresh).toHaveLastReturnedWith('/gaming');
  setGoogleAdManagerPath(null);
  expect(refresh).toHaveLastReturnedWith('/');
});
it('ignores server writes', () => {
  vi.stubGlobal('window', undefined);
  try {
    const before = getGoogleAdManagerPath();
    setGoogleAdManagerPath('/private');
    expect(getGoogleAdManagerPath()).toBe(before);
  } finally {
    vi.unstubAllGlobals();
  }
});
