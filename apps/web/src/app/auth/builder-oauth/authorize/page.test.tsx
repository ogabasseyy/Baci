import { isValidElement, Suspense } from 'react';
import { expect, it, vi } from 'vitest';
import { BuilderOAuthConsent } from './builder-oauth-consent';
import BuilderOAuthAuthorization from './page';

vi.mock('./builder-oauth-consent', () => ({ BuilderOAuthConsent: vi.fn() }));

it('keeps request-time consent work below the prerender Suspense boundary', () => {
  const props = {
    searchParams: Promise.resolve({ authorization_id: 'opaque-request' }),
  };
  const result = BuilderOAuthAuthorization(props);
  expect(result.type).toBe(Suspense);
  const child: unknown = result.props.children;
  expect(isValidElement(child) && child.type).toBe(BuilderOAuthConsent);
  expect(isValidElement(child) && child.props).toEqual(props);
  expect(BuilderOAuthConsent).not.toHaveBeenCalled();
});
