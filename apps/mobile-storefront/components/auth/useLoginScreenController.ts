import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, type TextInputInstance } from 'react-native';
import type { LoginAuthMethod } from '@/components/auth/LoginEmailStep';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useKeyboard } from '@/hooks/use-keyboard';
import { createLogger } from '@/lib/logger';
import {
  getAuthLoginResumeState,
  saveAuthLoginResumeState,
} from './login-resume-state';
import {
  type AuthStep,
  dismissAuthenticatedLogin,
  getValidatedLoginEmailHint,
  getValidatedLoginMode,
  normalizeEmail,
  resolveAuthMethodToggle,
  returnToEmailFromAuthStep,
  validateLoginEmailInput,
} from './login-screen-controller.helpers';
import { createLoginSocialSignInHandler } from './login-social-sign-in';
import { useLoginAuthStore } from './use-login-auth-store';
import { useLoginEmailHintGuidance } from './use-login-email-hint-guidance';
import { useLoginHardwareBackHandler } from './useLoginHardwareBackHandler';

const log = createLogger('Login');

export function useLoginScreenController() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const {
    email: emailParam,
    mode,
    reauth,
    returnTo,
  } = useLocalSearchParams<{
    email?: string;
    mode?: string;
    reauth?: string;
    returnTo?: string;
  }>();
  const resumeReturnTo = returnTo ?? null;
  const validatedMode = getValidatedLoginMode(mode);
  const initialEmail = getValidatedLoginEmailHint(emailParam);

  const dismissAndNavigate = () => dismissAuthenticatedLogin(returnTo);

  const {
    signInWithOtp,
    verifyOtp,
    signInWithGoogle,
    isLoading,
    signInWithPassword,
    signInWithApple,
    user,
    isInitialized,
  } = useLoginAuthStore();

  const [step, setStep] = useState<AuthStep>('email');
  const [authMethod, setAuthMethod] = useState<LoginAuthMethod>('otp');
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isAppleLoading, setIsAppleLoading] = useState(false);
  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [_isAppleAvailable, setIsAppleAvailable] = useState(false);

  const { dismissKeyboard, withKeyboardDismiss } = useKeyboard();

  const otpInputRef = useRef<TextInputInstance>(null);
  const isMountedRef = useRef(true);
  const isVerifyingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isInitialized && user && reauth !== '1') {
      dismissAuthenticatedLogin(returnTo);
    }
  }, [isInitialized, user, reauth, returnTo]);

  const emailHintGuidance = useLoginEmailHintGuidance({
    currentEmail: email,
    emailParam,
    initialEmail,
    onError: (error) =>
      log.warn('Failed to load receipt claim email hint', error),
    returnTo,
  });

  useEffect(() => {
    if (validatedMode !== 'otp') {
      return;
    }

    let isActive = true;

    getAuthLoginResumeState(resumeReturnTo)
      .then((resumeState) => {
        if (!(isActive && resumeState)) {
          return;
        }

        setEmail(resumeState.email);
        setStep('otp');
        setOtp('');
        setOtpError(null);
      })
      .catch((error) => {
        log.warn('Failed to restore pending OTP login state', error);
      });

    return () => {
      isActive = false;
    };
  }, [validatedMode, resumeReturnTo]);

  useEffect(() => {
    if (step !== 'otp') {
      return;
    }

    const animationFrameId = requestAnimationFrame(() => {
      otpInputRef.current?.focus();
    });

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [step]);

  const handleContinue = withKeyboardDismiss(async () => {
    const { error, normalizedEmail } = validateLoginEmailInput(email);

    if (error) {
      setEmailError(error);
      return;
    }

    setEmailError(null);

    if (authMethod === 'otp') {
      const result = await signInWithOtp(normalizedEmail);
      if (result.success) {
        await saveAuthLoginResumeState({
          email: normalizedEmail,
          returnTo: resumeReturnTo,
          step: 'otp',
        });
        setEmail(normalizedEmail);
        setStep('otp');
        router.setParams({ mode: 'otp' });
      } else {
        Alert.alert(
          'Error',
          result.error || 'Failed to send verification code'
        );
      }
    } else {
      setEmail(normalizedEmail);
      setStep('password');
    }
  });

  const handleToggleAuthMethod = () => {
    const next = resolveAuthMethodToggle(authMethod, email);
    setAuthMethod(next.authMethod);
    setEmailError(null);
    if (!next.passwordEmail) return;
    // Dismiss only when the step advances; else they still need to type.
    dismissKeyboard();
    setEmail(next.passwordEmail);
    setStep('password');
  };

  const handlePasswordSignIn = withKeyboardDismiss(async () => {
    if (!password) {
      setPasswordError('Password is required');
      return;
    }

    const result = await signInWithPassword(normalizeEmail(email), password);

    if (result.success) {
      dismissAndNavigate();
    } else {
      Alert.alert('Error', result.error || 'Failed to sign in');
    }
  });

  const handleResendOtp = async () => {
    setOtp('');
    const normalizedEmail = normalizeEmail(email);
    const result = await signInWithOtp(normalizedEmail);

    if (result.success) {
      await saveAuthLoginResumeState({
        email: normalizedEmail,
        returnTo: resumeReturnTo,
        step: 'otp',
      });
      Alert.alert(
        'Success',
        'A new verification code has been sent to your email'
      );
      return true;
    } else {
      Alert.alert(
        'Error',
        result.error || 'Failed to resend verification code'
      );
      return false;
    }
  };

  const handleBack = () => {
    if (returnToEmailFromAuthStep(step, { setOtp, setPassword, setStep })) {
      return;
    }

    router.back();
  };

  useLoginHardwareBackHandler({
    setIsAppleAvailable,
    setOtp,
    setPassword,
    setStep,
    step,
  });

  const onReauthSuccess = reauth === '1' ? dismissAndNavigate : undefined;
  const handleGoogleSignIn = createLoginSocialSignInHandler({
    errorMessage: 'Failed to sign in with Google',
    loading: setIsGoogleLoading,
    log,
    onSuccess: onReauthSuccess,
    provider: 'Google',
    signIn: signInWithGoogle,
  });
  const handleAppleSignIn = createLoginSocialSignInHandler({
    errorMessage: 'Failed to sign in with Apple',
    loading: setIsAppleLoading,
    log,
    onSuccess: onReauthSuccess,
    provider: 'Apple',
    signIn: signInWithApple,
  });

  return {
    authMethod,
    colorScheme,
    colors,
    dismissAndNavigate,
    email,
    emailError,
    emailHintGuidance,
    handleAppleSignIn,
    handleBack,
    handleContinue,
    handleGoogleSignIn,
    handlePasswordSignIn,
    handleResendOtp,
    handleToggleAuthMethod,
    isAppleLoading,
    isGoogleLoading,
    isLoading,
    isMountedRef,
    isVerifyingRef,
    otp,
    otpError,
    otpInputRef,
    password,
    passwordError,
    setAuthMethod,
    setEmail,
    setEmailError,
    setOtp,
    setOtpError,
    setPassword,
    setPasswordError,
    setShowPassword,
    setStep,
    showPassword,
    signInWithOtp,
    step,
    verifyOtp,
  };
}
