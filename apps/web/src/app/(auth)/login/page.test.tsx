import { render, screen } from '@testing-library/react';
import { isValidElement, type ReactNode, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockLoginClient = vi.hoisted(() =>
  vi.fn((props: { defaultEmail: string; redirectTo: string }) => (
    <div>
      <output aria-label="email">email:{props.defaultEmail}</output>
      <output aria-label="redirect">redirect:{props.redirectTo}</output>
    </div>
  ))
);

vi.mock('./pilot-login-client', () => ({
  PilotLoginClient: (props: { redirectTo: string }) => (
    <output aria-label="pilot return">{props.redirectTo}</output>
  ),
}));

vi.mock('@/app/(auth)/login/login-client', () => ({
  default: mockLoginClient,
}));

import LoginLoadingFallback from '@/app/(auth)/login/login-loading-fallback';
import { LoginPageContent } from '@/app/(auth)/login/login-page-content';
import LoginPage, { metadata } from '@/app/(auth)/login/page';

describe('LoginPage', () => {
  beforeEach(() => {
    mockLoginClient.mockClear();
  });

  afterEach(() => vi.unstubAllEnvs());

  const preview = '/builder/experience/preview';
  const destination = `${preview}?merchant=10000000-0000-4000-8000-000000000001&build=20000000-0000-4000-8000-000000000001&routeId=home`;
  const fromChatGPT = `${destination}&utm_source=chatgpt.com`;

  it.each([
    [destination, destination],
    [fromChatGPT, destination],
    [`${fromChatGPT}&utm_source=chatgpt.com`, preview],
    [`${fromChatGPT}&redirect=https://elsewhere.test`, preview],
    [`${destination}&utm_source=other`, preview],
    [`${destination}&routeId=other`, preview],
    ['//elsewhere.test/builder/experience/preview', preview],
    ['/dashboard', preview],
    ['/builder/experience/preview?build=other', preview],
  ])('preserves the pilot destination across ChatGPT sign-in only for valid return paths (%s)', async (redirect, expected) => {
    vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'builder-mcp.usebaci.com');
    render(
      await LoginPageContent({ searchParams: Promise.resolve({ redirect }) })
    );
    expect(
      screen.getByRole('status', { name: 'pilot return' }).textContent
    ).toBe(expected);
    expect(mockLoginClient).not.toHaveBeenCalled();
  });

  it('does not use the pilot form on the normal app host', async () => {
    vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({ redirect: '/dashboard' }),
      })
    );
    expect(mockLoginClient).toHaveBeenCalledOnce();
  });

  it('passes canonical redirect and email search params to the login client', async () => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({
          email: 'admin@example.com',
          redirect: '/admin',
        }),
      })
    );

    expect(screen.getByRole('status', { name: 'email' })).toHaveTextContent(
      'email:admin@example.com'
    );
    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      'redirect:/admin'
    );
  });

  it('prefers canonical redirect over legacy redirectTo', async () => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({
          redirect: '/merchant',
          redirectTo: '/admin',
        }),
      })
    );

    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      'redirect:/merchant'
    );
  });

  it('keeps legacy redirectTo compatibility when canonical redirect is absent', async () => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({
          redirectTo: '/admin',
        }),
      })
    );

    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      'redirect:/admin'
    );
  });

  it('falls back to dashboard and an empty email when optional params are absent', async () => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({}),
      })
    );

    expect(screen.getByRole('status', { name: 'email' })).toHaveTextContent(
      'email:'
    );
    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      'redirect:/dashboard'
    );
  });

  it('handles redirects without an email param', async () => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({ redirect: '/dashboard' }),
      })
    );

    expect(screen.getByRole('status', { name: 'email' })).toHaveTextContent(
      'email:'
    );
    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      'redirect:/dashboard'
    );
  });

  it.each([
    ['redirect object', { redirect: { nested: true } }],
    ['redirect null', { redirect: null }],
    ['email object', { email: { nested: true }, redirect: '/admin' }],
    ['email null', { email: null, redirect: '/admin' }],
    ['very long redirect', { redirect: `/${'a'.repeat(5000)}` }],
  ])('handles malformed %s search params without crashing', async (_label, params) => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve(
          params as Record<string, string | string[] | undefined>
        ),
      })
    );

    expect(screen.getByRole('status', { name: 'email' })).toHaveTextContent(
      /^email:/
    );
    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      /^redirect:/
    );
  });

  it('uses the first redirect and email value when search params are arrays', async () => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({
          email: ['first@example.com', 'second@example.com'],
          redirect: ['/admin', '/dashboard'],
        }),
      })
    );

    expect(screen.getByRole('status', { name: 'email' })).toHaveTextContent(
      'email:first@example.com'
    );
    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      'redirect:/admin'
    );
  });

  it('sanitizes unsafe redirect search params on the server', async () => {
    render(
      await LoginPageContent({
        searchParams: Promise.resolve({
          redirect: 'https://evil.example/admin',
        }),
      })
    );

    expect(screen.getByRole('status', { name: 'redirect' })).toHaveTextContent(
      'redirect:/dashboard'
    );
  });

  it('surfaces rejected search params instead of masking the failure', async () => {
    await expect(
      LoginPageContent({
        searchParams: Promise.reject(new Error('search params failed')),
      })
    ).rejects.toThrow('search params failed');
  });

  it('wraps request search params in the login loading boundary', () => {
    const element = LoginPage({ searchParams: Promise.resolve({}) });

    expect(isValidElement<{ fallback: ReactNode }>(element)).toBe(true);
    if (!isValidElement<{ fallback: ReactNode }>(element)) {
      throw new Error('Expected login page to return a React element');
    }

    expect(element.type).toBe(Suspense);
    expect(element.props.fallback).toEqual(<LoginLoadingFallback />);
  });

  it('marks the route as noindex to keep auth pages out of Search Console', () => {
    expect(metadata.robots).not.toBeNull();
    expect(typeof metadata.robots).toBe('object');
    expect(metadata.robots).toEqual(
      expect.objectContaining({
        index: false,
        follow: false,
      })
    );
  });
});
