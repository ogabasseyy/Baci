import type { User } from '@supabase/supabase-js';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { create as mockCreate } from 'zustand';

const mockRouterPush = jest.fn();
const mockRouterReplace = jest.fn();
const mockTriggerHaptic = jest.fn();
const mockSignInWithGoogle = jest.fn();
const mockSignInWithApple = jest.fn();

jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockRouterPush(...args),
    replace: (...args: unknown[]) => mockRouterReplace(...args),
  },
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: jest.fn(),
    },
  },
}));

jest.mock('./useHapticFeedback', () => ({
  useHapticFeedback: () => ({
    triggerHaptic: (...args: unknown[]) => mockTriggerHaptic(...args),
  }),
}));

jest.mock('@/stores/auth-store', () => {
  return {
    useAuthStore: mockCreate(() => ({
      signInWithApple: (...args: unknown[]) => mockSignInWithApple(...args),
      signInWithGoogle: (...args: unknown[]) => mockSignInWithGoogle(...args),
      user: null,
    })),
  };
});

import { useAuthStore } from '@/stores/auth-store';
import { useSignInForm } from './useSignInForm';

function makeUser(id: string): User {
  return {
    id,
    app_metadata: {},
    aud: 'authenticated',
    created_at: '2026-04-03T00:00:00.000Z',
    email: `${id}@example.com`,
    role: 'authenticated',
    updated_at: '2026-04-03T00:00:00.000Z',
    user_metadata: {},
  } as User;
}

describe('useSignInForm', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockSignInWithGoogle.mockResolvedValue({ success: true });
    mockSignInWithApple.mockResolvedValue({ success: true });

    act(() => {
      useAuthStore.setState({
        signInWithApple: (...args: unknown[]) => mockSignInWithApple(...args),
        signInWithGoogle: (...args: unknown[]) => mockSignInWithGoogle(...args),
        user: null,
      });
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sets error when Apple sign-in fails', async () => {
    mockSignInWithApple.mockResolvedValue({
      success: false,
      error: 'Apple sign-in failed. Please try again.',
    });

    const onSuccess = jest.fn();
    const { result } = renderHook(() => useSignInForm({ onSuccess }));

    await act(async () => {
      await result.current.handleAppleSignIn();
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      'Apple sign-in failed. Please try again.'
    );
  });

  it('sets error when sign-in with invalid credentials fails', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { supabase } = require('@/lib/supabase');
    supabase.auth.signInWithPassword.mockResolvedValue({
      error: { message: 'Invalid login credentials' },
      data: { user: null, session: null },
    });

    const onSuccess = jest.fn();
    const { result } = renderHook(() => useSignInForm({ onSuccess }));

    await act(async () => {
      result.current.setValue('email', 'test@example.com');
      result.current.setValue('password', 'wrongpassword');
    });

    await act(async () => {
      await result.current.handleSignIn();
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
  });

  it('reacts to Google auth state changes after the browser round-trip', async () => {
    const onSuccess = jest.fn();
    const { result } = renderHook(() => useSignInForm({ onSuccess }));

    await act(async () => {
      await result.current.handleGoogleSignIn();
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(mockRouterReplace).not.toHaveBeenCalled();

    act(() => {
      useAuthStore.setState({ user: makeUser('google-user') });
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(mockRouterReplace).toHaveBeenCalledWith('/checkout');
    });
  });

  it('keeps checkout pending when Google takes more than 30 seconds to return', async () => {
    const onSuccess = jest.fn();
    let finishGoogle!: (result: { success: boolean }) => void;
    mockSignInWithGoogle.mockReturnValueOnce(
      new Promise((resolve) => {
        finishGoogle = resolve;
      })
    );
    const { result } = renderHook(() => useSignInForm({ onSuccess }));

    let attempt!: Promise<void>;
    act(() => {
      attempt = result.current.handleGoogleSignIn();
    });
    act(() => {
      jest.advanceTimersByTime(30_622);
    });

    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(true);
    expect(mockTriggerHaptic).not.toHaveBeenCalledWith('error');

    // Supabase publishes the user before the provider action finishes.
    act(() => {
      useAuthStore.setState({ user: makeUser('google-user') });
    });
    await act(async () => {
      finishGoogle({ success: true });
      await attempt;
    });
    act(() => {
      jest.advanceTimersByTime(30_000);
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(mockRouterReplace).toHaveBeenCalledTimes(1);
    expect(mockRouterReplace).toHaveBeenCalledWith('/checkout');
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('does not display a timeout when a long Google sign-in is cancelled', async () => {
    mockSignInWithGoogle.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(
            () => resolve({ success: false, error: 'Sign in was cancelled' }),
            45_000
          );
        })
    );
    const onSuccess = jest.fn();
    const { result } = renderHook(() => useSignInForm({ onSuccess }));

    act(() => {
      void result.current.handleGoogleSignIn();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(80_000);
    });

    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(mockTriggerHaptic).not.toHaveBeenCalledWith('error');
  });

  it('recovers from a stalled social sign-in if auth state never updates', async () => {
    const onSuccess = jest.fn();
    const { result } = renderHook(() => useSignInForm({ onSuccess }));

    await act(async () => {
      await result.current.handleGoogleSignIn();
    });

    await act(async () => {
      jest.advanceTimersByTime(30000);
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBe('Sign-in timed out. Please try again.');
  });

  it('preserves checkoutGroup when email/password sign-in succeeds', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { supabase } = require('@/lib/supabase');
    supabase.auth.signInWithPassword.mockResolvedValue({
      error: null,
      data: { user: makeUser('email-user'), session: {} },
    });

    const onSuccess = jest.fn();
    const { result } = renderHook(() =>
      useSignInForm({ onSuccess, checkoutGroup: 'pod' })
    );

    await act(async () => {
      result.current.setValue('email', 'buyer@example.com');
      result.current.setValue('password', 'ValidPassword123!');
    });

    await act(async () => {
      await result.current.handleSignIn();
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(mockRouterReplace).toHaveBeenCalledWith({
      pathname: '/checkout',
      params: { group: 'pod' },
    });
  });

  it('preserves checkoutGroup when social sign-in succeeds', async () => {
    const onSuccess = jest.fn();
    const { result } = renderHook(() =>
      useSignInForm({ onSuccess, checkoutGroup: 'prepaid' })
    );

    await act(async () => {
      await result.current.handleGoogleSignIn();
    });

    act(() => {
      useAuthStore.setState({ user: makeUser('social-user') });
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(mockRouterReplace).toHaveBeenCalledWith({
        pathname: '/checkout',
        params: { group: 'prepaid' },
      });
    });
  });
});
