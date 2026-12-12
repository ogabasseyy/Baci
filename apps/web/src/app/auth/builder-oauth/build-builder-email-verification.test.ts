import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildBuilderEmailVerification } from './build-builder-email-verification';

it('accepts a six-digit code or a supported email link and refuses foreign hosts', () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  try {
    expect(
      buildBuilderEmailVerification('owner@example.com', ' 123456 ')
    ).toEqual({ email: 'owner@example.com', token: '123456', type: 'email' });
    expect(
      buildBuilderEmailVerification(
        'owner@example.com',
        `https://project.supabase.co/auth/v1/verify?token=${'a'.repeat(56)}&type=signup`
      )
    ).toEqual({ token_hash: 'a'.repeat(56), type: 'signup' });
    expect(
      buildBuilderEmailVerification(
        'owner@example.com',
        `https://other.example/auth/v1/verify?token=${'a'.repeat(56)}&type=signup`
      )
    ).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});
