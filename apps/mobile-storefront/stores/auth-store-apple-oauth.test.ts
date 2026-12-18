import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Session, User } from '@supabase/supabase-js';

const mockIsAvailableAsync = jest.fn<() => Promise<boolean>>();
const mockSignInAsync = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSignInWithIdToken =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateUser = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRpc = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSyncAuthenticatedState =
  jest.fn<(...args: unknown[]) => Promise<void>>();
const mockLogWarn = jest.fn();
const mockLogError = jest.fn();

jest.mock('expo-apple-authentication', () => ({
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  isAvailableAsync: () => mockIsAvailableAsync(),
  signInAsync: (...args: unknown[]) => mockSignInAsync(...args),
}));

jest.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithIdToken: (...args: unknown[]) => mockSignInWithIdToken(...args),
      updateUser: (...args: unknown[]) => mockUpdateUser(...args),
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

jest.mock('./auth-store-sync', () => ({
  syncAuthenticatedState: (...args: unknown[]) =>
    mockSyncAuthenticatedState(...args),
}));

jest.mock('../lib/logger', () => ({
  createLogger: () => ({
    error: (...args: unknown[]) => mockLogError(...args),
    warn: (...args: unknown[]) => mockLogWarn(...args),
  }),
}));

import type { AuthState } from './auth-store.types';
import { createAppleOAuthAction } from './auth-store-apple-oauth';

function buildUser(overrides: Partial<User> = {}): User {
  return {
    app_metadata: {},
    aud: 'authenticated',
    created_at: '2026-08-30T00:00:00Z',
    email: 'chidi@example.com',
    id: 'user-apple-1',
    role: 'authenticated',
    updated_at: '2026-08-30T00:00:00Z',
    user_metadata: {},
    ...overrides,
  };
}

function buildSession(user: User): Session {
  return {
    access_token: 'apple-access-token',
    expires_at: 1_800_000_000,
    expires_in: 3_600,
    refresh_token: 'apple-refresh-token',
    token_type: 'bearer',
    user,
  };
}

function buildStore(merchantId: string | null = 'merchant-1') {
  const initialUser = null;
  let state: Pick<AuthState, 'error' | 'isLoading' | 'merchantId' | 'user'> = {
    error: null,
    isLoading: false,
    merchantId,
    user: initialUser,
  };
  const set = (partial: Partial<AuthState>) => {
    state = { ...state, ...partial };
  };
  const get = () => state as AuthState;
  return {
    getState: () => state,
    signInWithApple: createAppleOAuthAction(set, get),
  };
}

describe('createAppleOAuthAction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsAvailableAsync.mockResolvedValue(true);
    mockUpdateUser.mockResolvedValue({ data: { user: null }, error: null });
    mockRpc.mockResolvedValue({ error: null });
    mockSyncAuthenticatedState.mockResolvedValue(undefined);
  });

  it('signs in with Apple, syncs state, and persists first-time full_name', async () => {
    const user = buildUser();
    const session = buildSession(user);
    mockSignInAsync.mockResolvedValueOnce({
      fullName: { familyName: 'Anagonye', givenName: 'Chidi' },
      identityToken: 'apple-id-token',
    });
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: { session, user },
      error: null,
    });
    const store = buildStore('merchant-1');

    const result = await store.signInWithApple();

    expect(result).toEqual({ success: true });
    expect(mockSyncAuthenticatedState).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      session,
      set: expect.any(Function),
      user,
    });
    expect(mockUpdateUser).toHaveBeenCalledWith({
      data: { full_name: 'Chidi Anagonye' },
    });
    expect(mockRpc).toHaveBeenCalledWith('upsert_customer_on_auth', {
      p_email: 'chidi@example.com',
      p_full_name: 'Chidi Anagonye',
      p_merchant_id: 'merchant-1',
      p_phone: null,
      p_user_id: 'user-apple-1',
    });
    expect(store.getState().isLoading).toBe(false);
  });

  it('logs a warning without failing sign-in when customer upsert RPC fails', async () => {
    const user = buildUser();
    const session = buildSession(user);
    mockSignInAsync.mockResolvedValueOnce({
      fullName: { familyName: 'Anagonye', givenName: 'Chidi' },
      identityToken: 'apple-id-token',
    });
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: { session, user },
      error: null,
    });
    mockRpc.mockResolvedValueOnce({ error: { message: 'RPC timeout' } });
    const store = buildStore('merchant-1');

    const result = await store.signInWithApple();

    expect(result).toEqual({ success: true });
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Failed to upsert customer after Apple auth:',
      {
        error: 'RPC timeout',
        merchantId: 'merchant-1',
        userId: 'user-apple-1',
      }
    );
    expect(store.getState().isLoading).toBe(false);
  });

  it('skips updateUser and RPC when full_name already exists', async () => {
    const user = buildUser({ user_metadata: { full_name: 'Chidi Anagonye' } });
    const session = buildSession(user);
    mockSignInAsync.mockResolvedValueOnce({
      fullName: { familyName: 'Anagonye', givenName: 'Chidi' },
      identityToken: 'apple-id-token',
    });
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: { session, user },
      error: null,
    });
    const store = buildStore('merchant-1');

    const result = await store.signInWithApple();

    expect(result).toEqual({ success: true });
    expect(mockUpdateUser).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns cancelled without setting an error on ERR_REQUEST_CANCELED', async () => {
    mockSignInAsync.mockRejectedValueOnce(
      Object.assign(new Error('User cancelled'), {
        code: 'ERR_REQUEST_CANCELED',
      })
    );
    const store = buildStore();

    const result = await store.signInWithApple();

    expect(result).toEqual({ success: false, error: 'Sign in was cancelled' });
    expect(store.getState().error).toBeNull();
    expect(store.getState().isLoading).toBe(false);
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it('fails when Apple Authentication is unavailable or identity token is missing', async () => {
    mockIsAvailableAsync.mockResolvedValueOnce(false);
    const store = buildStore();

    const unavailable = await store.signInWithApple();
    expect(unavailable).toEqual({
      success: false,
      error: 'Apple Authentication is not available on this device',
    });
    expect(store.getState().isLoading).toBe(false);

    mockIsAvailableAsync.mockResolvedValueOnce(true);
    mockSignInAsync.mockResolvedValueOnce({ identityToken: null });
    const noToken = await store.signInWithApple();
    expect(noToken).toEqual({
      success: false,
      error: 'Apple Sign-In failed: No identity token received',
    });
    expect(store.getState().error).toBe(
      'Apple Sign-In failed: No identity token received'
    );
  });

  it('returns failure when signInWithIdToken errors or omits user', async () => {
    mockSignInAsync.mockResolvedValue({ identityToken: 'apple-id-token' });
    mockSignInWithIdToken.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { message: 'Invalid identity token' },
    });
    const store = buildStore();

    const idTokenError = await store.signInWithApple();
    expect(idTokenError).toEqual({
      success: false,
      error: 'Invalid identity token',
    });
    expect(store.getState().error).toBe('Invalid identity token');

    mockSignInWithIdToken.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: null,
    });
    const missingUser = await store.signInWithApple();
    expect(missingUser).toEqual({
      success: false,
      error: 'Unable to complete sign-in. Please try again.',
    });
    expect(store.getState().isLoading).toBe(false);
  });
});
