import type { PayOnDeliveryCheckoutGroup } from '@baci/shared/contracts';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { AccessibilityInfo } from 'react-native';
import { supabase } from '@/lib/supabase';
import { trackCheckoutProgress } from '@/services/checkout-progress';
import { useAuthStore } from '@/stores/auth-store';
import type { SignInFormData, UseSignInFormReturn } from '../types';
import { getUserFriendlyError, SOCIAL_ERROR_MESSAGES } from '../utils';
import { signInSchema } from '../utils/validation';
import { useHapticFeedback } from './useHapticFeedback';

interface SocialSignInAttempt {
  timeout?: ReturnType<typeof setTimeout>;
}

interface UseSignInFormOptions {
  onSuccess: () => void;
  // Only the standalone SignInForm routes directly. Cart owns recovery and navigation.
  checkoutGroup?: PayOnDeliveryCheckoutGroup;
}

function getCheckoutRouteDestination(
  checkoutGroup?: PayOnDeliveryCheckoutGroup
) {
  return checkoutGroup && checkoutGroup !== 'all'
    ? ({ pathname: '/checkout', params: { group: checkoutGroup } } as const)
    : ('/checkout' as const);
}

/**
 * Run the email/password sign-in request and translate failures into a
 * user-friendly error message. Lives at module scope so the hook body stays
 * free of try/finally + throw statements, which React Compiler cannot lower.
 */
async function signInWithEmailPassword(
  data: SignInFormData
): Promise<string | null> {
  try {
    const { error: loginError } = await supabase.auth.signInWithPassword({
      email: data.email.trim().toLowerCase(),
      password: data.password,
    });

    if (loginError) {
      return getUserFriendlyError(loginError);
    }

    return null;
  } catch (err) {
    return getUserFriendlyError(err);
  }
}

/**
 * Custom hook for sign-in form logic
 *
 * Handles:
 * - Form state and validation (via React Hook Form + Zod)
 * - Email/password authentication
 * - Social sign-in (Google, Apple)
 * - Error handling and user feedback
 * - Haptic feedback
 */
export function useSignInForm({
  onSuccess,
  checkoutGroup,
}: UseSignInFormOptions): UseSignInFormReturn {
  const { triggerHaptic } = useHapticFeedback();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingSocialSignIn = useRef<SocialSignInAttempt | null>(null);

  // Auth store methods
  const signInWithGoogle = useAuthStore((state) => state.signInWithGoogle);
  const signInWithApple = useAuthStore((state) => state.signInWithApple);

  // React Hook Form with manual validation
  const {
    control,
    handleSubmit,
    formState: { errors },
    setValue,
    setError: setFormError,
  } = useForm<SignInFormData>({
    defaultValues: {
      email: '',
      password: '',
    },
    mode: 'onBlur',
  });

  /**
   * Clear the current error state
   */
  const clearError = () => {
    if (error) setError(null);
  };

  useEffect(() => {
    return () => {
      clearTimeout(pendingSocialSignIn.current?.timeout);
      pendingSocialSignIn.current = null;
    };
  }, []);

  // Supabase can publish the user before the provider action resolves.
  useEffect(() => {
    return useAuthStore.subscribe((state) => {
      const attempt = pendingSocialSignIn.current;
      if (!state.user || !attempt) return;

      clearTimeout(attempt.timeout);
      pendingSocialSignIn.current = null;
      setIsLoading(false);
      triggerHaptic('success');
      onSuccess();
      if (checkoutGroup)
        router.replace(getCheckoutRouteDestination(checkoutGroup));
    });
  }, [checkoutGroup, onSuccess, triggerHaptic]);

  /**
   * Validate form data with Zod and set field errors
   */
  const validateForm = (data: SignInFormData): boolean => {
    const result = signInSchema.safeParse(data);

    if (!result.success) {
      // Set field-level errors from Zod
      result.error.issues.forEach((issue) => {
        const field = issue.path[0] as keyof SignInFormData;
        if (field) {
          setFormError(field, { message: issue.message });
        }
      });
      triggerHaptic('warning');
      return false;
    }

    return true;
  };

  /**
   * Handle email/password sign-in
   */
  const handleSignIn = handleSubmit(async (data) => {
    // Validate with Zod
    if (!validateForm(data)) {
      return;
    }

    triggerHaptic('light');
    setIsLoading(true);
    setError(null);

    const friendlyError = await signInWithEmailPassword(data);

    if (friendlyError) {
      setError(friendlyError);
      triggerHaptic('error');

      // Announce error to screen readers
      AccessibilityInfo.announceForAccessibility(friendlyError);
    } else {
      triggerHaptic('success');
      onSuccess();
      if (checkoutGroup)
        router.replace(getCheckoutRouteDestination(checkoutGroup));
    }

    setIsLoading(false);
  });

  const handleSocialSignIn = async (provider: 'google' | 'apple') => {
    if (pendingSocialSignIn.current) return;
    trackCheckoutProgress(
      provider === 'google' ? 'google_started' : 'apple_started'
    );
    const attempt: SocialSignInAttempt = {};
    pendingSocialSignIn.current = attempt;
    triggerHaptic('light');
    setIsLoading(true);
    setError(null);

    const signIn = provider === 'google' ? signInWithGoogle : signInWithApple;
    let result: Awaited<ReturnType<typeof signIn>>;
    try {
      result = await signIn();
    } catch {
      result = { success: false, error: SOCIAL_ERROR_MESSAGES[provider] };
    }

    if (pendingSocialSignIn.current !== attempt) return;
    if (!result.success) {
      pendingSocialSignIn.current = null;
      setIsLoading(false);
      if (!result.error || result.error === SOCIAL_ERROR_MESSAGES.cancelled)
        trackCheckoutProgress('sign_in_cancelled');
      else {
        trackCheckoutProgress('sign_in_failed', { reason: 'social' });
        setError(result.error);
        triggerHaptic('error');
        AccessibilityInfo.announceForAccessibility(result.error);
      }
      return;
    }

    // Only bound the wait for a missing store update after success. Choosing
    // an account or completing two-factor authentication can take minutes.
    attempt.timeout = setTimeout(() => {
      if (pendingSocialSignIn.current !== attempt) return;
      pendingSocialSignIn.current = null;
      setIsLoading(false);
      trackCheckoutProgress('sign_in_failed', { reason: 'timeout' });
      setError('Sign-in timed out. Please try again.');
      triggerHaptic('error');
    }, 30_000);
  };

  /**
   * Navigate to forgot password screen
   */
  const handleForgotPassword = () => {
    triggerHaptic('light');
    router.push('/auth/login?mode=forgot');
  };

  return {
    // Form control
    control,
    errors,
    setValue,

    // State
    isLoading,
    error,

    // Handlers
    handleSignIn,
    handleGoogleSignIn: () => handleSocialSignIn('google'),
    handleAppleSignIn: () => handleSocialSignIn('apple'),
    handleForgotPassword,
    clearError,
  };
}
