import { beforeEach, expect, it, vi } from 'vitest';

const { createClient, getSupabaseAnonKey, getSupabaseUrl } = vi.hoisted(() => ({
  createClient: vi.fn(),
  getSupabaseAnonKey: vi.fn(),
  getSupabaseUrl: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient }));
vi.mock('@/env', () => ({ getSupabaseAnonKey, getSupabaseUrl }));

const { createBuilderOnboardingClient } = await import('./onboarding-session');

beforeEach(() => {
  vi.resetAllMocks();
  getSupabaseUrl.mockReturnValue('https://project.supabase.co');
  getSupabaseAnonKey.mockReturnValue('synthetic-publishable-key');
  createClient.mockImplementation(() => ({ auth: {} }));
});

it('makes independent anonymous clients with request-local session storage', () => {
  expect(createBuilderOnboardingClient()).not.toBe(
    createBuilderOnboardingClient()
  );
  expect(createClient).toHaveBeenCalledTimes(2);
  for (const call of createClient.mock.calls) {
    expect(call).toEqual([
      'https://project.supabase.co',
      'synthetic-publishable-key',
      {
        auth: {
          autoRefreshToken: false,
          detectSessionInUrl: false,
          persistSession: false,
        },
      },
    ]);
  }
});

it('does not construct an auth client if the publishable key is unavailable', () => {
  getSupabaseAnonKey.mockImplementationOnce(() => {
    throw new Error('Missing publishable key');
  });
  expect(() => createBuilderOnboardingClient()).toThrow(
    'Missing publishable key'
  );
  expect(createClient).not.toHaveBeenCalled();
});
