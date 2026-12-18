// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { setTestCookie } from './set-test-cookie';

it('seeds and expires cookies that browser code can read immediately', () => {
  setTestCookie('fixture_hint=1; Path=/');
  expect(document.cookie).toContain('fixture_hint=1');
  setTestCookie('fixture_hint=; Path=/; Max-Age=0');
  expect(document.cookie).not.toContain('fixture_hint=');
});
