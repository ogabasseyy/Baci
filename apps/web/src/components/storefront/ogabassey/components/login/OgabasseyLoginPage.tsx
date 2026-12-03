'use client';

/**
 * OgabasseyLoginPage Component
 *
 * 2026 Best Practices:
 * - Modular architecture with separated concerns
 * - Custom hook for business logic
 * - Composable UI components
 * - Full accessibility support
 */

import { useRouter } from 'next/navigation';
import { usePrivateSearchParamsState } from '@/hooks/use-private-search-params';
import { Suspense, useEffect } from 'react';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { useMerchant } from '@/hooks/use-merchant-client';
import { useReceiptClaimLoginHint } from '@/hooks/use-receipt-claim-login-hint';
import { sanitizeCustomerLoginEmailPrefill } from '@/lib/customer-login-prefill';
import { asRoute } from '@/lib/routes';
import { Logo as OgabasseyLogo } from '../Logo';
import {
  EmailForm,
  LoadingScreen,
  LoginFooter,
  LoginHeader,
  OtpVerificationForm,
} from './components';
import { useOgabasseyLogin } from './hooks';
import { sanitizeRedirect } from './utils';

/**
 * Ogabassey Premium Login Page
 *
 * Composed of modular sub-components:
 * - LoadingScreen: Loading state display
 * - LoginHeader: Back navigation
 * - EmailForm: Email entry with social sign-in
 * - OtpVerificationForm: OTP code verification
 * - LoginFooter: Footer branding
 */
export function OgabasseyLoginPage() {
  return (
    <Suspense
      fallback={<LoadingScreen message="Loading Ogabassey sign-in..." />}
    >
      <OgabasseyLoginPageContent />
    </Suspense>
  );
}

function OgabasseyLoginPageContent() {
  const router = useRouter();
  // `isReady` is false while hydrating a reloaded link, before the stashed
  // redirect target and email are readable.
  const { searchParams, isReady } = usePrivateSearchParamsState();
  const redirectTo = sanitizeRedirect(searchParams.get('redirect'));
  const initialEmail = sanitizeCustomerLoginEmailPrefill(
    searchParams.get('email')
  );

  const { loading: merchantLoading } = useMerchant();
  const { isAuthenticated, isLoading: authLoading } = useCustomerAuth();

  const {
    email,
    code,
    error,
    isSending,
    isVerifying,
    isGoogleLoading,
    isAppleLoading,
    isCodeSent,
    sentToEmail,
    setEmail,
    handleSendCode,
    handleCodeChange,
    handleCompleteCode,
    handleResendCode,
    handleChangeEmail,
    handleGoogleSignIn,
    handleAppleSignIn,
    verified,
    codeSentAt,
    resendSentAt,
  } = useOgabasseyLogin({ initialEmail, redirectTo });

  // The claim login hint is masked guidance (never the full address):
  // display it so the customer knows which inbox to open, but never
  // place it in the input — the OTP code must go to the real address.
  // Shared hook: clears the hint whenever the redirect target or prefill
  // changes so a stale masked address from a previous claim never lingers.
  const emailHint = useReceiptClaimLoginHint(
    isReady ? redirectTo : null,
    initialEmail || email
  );

  // Redirect if already authenticated
  useEffect(() => {
    if (isReady && !authLoading && isAuthenticated && !isVerifying && !verified) {
      router.push(asRoute(redirectTo));
    }
  }, [
    isReady,
    authLoading,
    isAuthenticated,
    isVerifying,
    verified,
    router,
    redirectTo,
  ]);

  // Show loading screen while checking auth/merchant
  if (merchantLoading || authLoading) {
    return (
      <LoadingScreen
        message={merchantLoading ? 'Loading store data...' : 'Checking authentication...'}
      />
    );
  }

  return (
    <div className="account-sign-in min-h-screen flex flex-col">
      <LoginHeader />

      {/* Main content */}
      <main className="flex-1 flex items-center justify-center p-4 relative z-10">
        {/* Clean Card with subtle shadow */}
        <div className="account-sign-in-card w-full max-w-md border rounded-3xl p-5 sm:p-8">
          {/* Logo */}
          <div className="text-center mb-8">
            <OgabasseyLogo className="h-10 mx-auto mb-6 text-primary" />
            <h1 className="text-2xl font-bold text-gray-900 mb-2">
              {verified ? 'You’re signed in' : isCodeSent ? 'Enter verification code' : 'Sign in or Create account'}
            </h1>
            <p className="text-gray-500 text-sm">
              {verified
                ? 'Returning to your previous page…'
                : isCodeSent
                ? `We sent a 6-digit code to ${sentToEmail}`
                : emailHint
                  ? `This receipt was sent to ${emailHint} — sign in with that address.`
                  : 'Enter your email to sign in or sign up instantly'}
            </p>
          </div>

          {!isCodeSent ? (
            <EmailForm
              email={email}
              onEmailChange={setEmail}
              onSubmit={handleSendCode}
              error={error}
              isSending={isSending}
              isGoogleLoading={isGoogleLoading}
              isAppleLoading={isAppleLoading}
              onGoogleSignIn={handleGoogleSignIn}
              onAppleSignIn={handleAppleSignIn}
            />
          ) : (
            <OtpVerificationForm
              continueHref={redirectTo}
              code={code}
              onCodeChange={handleCodeChange}
              onComplete={handleCompleteCode}
              onResend={handleResendCode}
              onChangeEmail={handleChangeEmail}
              error={error}
              isVerifying={isVerifying}
              isSending={isSending}
              verified={verified}
              sentAt={codeSentAt}
              resendSentAt={resendSentAt}
            />
          )}
        </div>
      </main>

      {/* Footer */}
      <LoginFooter />
    </div>
  );
}
