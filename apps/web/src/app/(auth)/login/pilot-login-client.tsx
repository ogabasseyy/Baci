'use client';

import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createClient } from '@/lib/supabase/client';

const steps = {
  password: {
    submit: 'Sign in',
    pending: 'Signing in…',
    error: 'Unable to sign in. Check your email and password.',
    alternate: 'Use an email code',
  },
  send: {
    submit: 'Send code',
    pending: 'Sending code…',
    error: 'Unable to send a code. Check your email and try again.',
    alternate: 'Use a password',
  },
  verify: {
    submit: 'Verify code',
    pending: 'Verifying code…',
    error: 'Unable to verify this code. Check the code and try again.',
    alternate: 'Change email or request a new code',
  },
} as const;

type SignInStep = keyof typeof steps;

export function PilotLoginClient({ redirectTo }: { redirectTo: string }) {
  const [step, setStep] = useState<SignInStep>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = steps[step];

  function changeStep(next: SignInStep) {
    setStep(next);
    setPassword('');
    setCode('');
    setFailed(false);
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setSubmitting(true);
    setFailed(false);
    try {
      const auth = createClient().auth;
      const address = email.trim();
      if (step === 'send') {
        const { error } = await auth.signInWithOtp({
          email: address,
          options: { shouldCreateUser: false },
        });
        if (error) throw Error('CODE_SEND_FAILED');
        setEmail(address);
        changeStep('verify');
        setSubmitting(false);
        return;
      }

      if (step === 'verify' && !/^\d{6}$/.test(code))
        throw Error('INVALID_CODE');

      const { data, error } =
        step === 'verify'
          ? await auth.verifyOtp({ email: address, token: code, type: 'email' })
          : await auth.signInWithPassword({ email: address, password });
      if (error || !data.session) throw Error('SIGN_IN_FAILED');
      window.location.assign(redirectTo);
    } catch {
      setFailed(true);
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm items-center px-6">
      <section className="w-full space-y-5">
        <h1 className="font-semibold text-2xl">Sign in to preview</h1>
        <form method="post" onSubmit={signIn} className="space-y-4">
          {step === 'verify' ? (
            <>
              <p className="break-words">Enter the code sent to {email}.</p>
              <label htmlFor="pilot-code" className="block space-y-1">
                <span>Code</span>
                <Input
                  id="pilot-code"
                  type="text"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </label>
            </>
          ) : (
            <label htmlFor="pilot-email" className="block space-y-1">
              <span>Email</span>
              <Input
                id="pilot-email"
                autoComplete="username"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
          )}
          {step === 'password' && (
            <label htmlFor="pilot-password" className="block space-y-1">
              <span>Password</span>
              <Input
                id="pilot-password"
                autoComplete="current-password"
                type="password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
          )}
          {failed && <p role="alert">{copy.error}</p>}
          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? copy.pending : copy.submit}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            className="w-full"
            onClick={() => changeStep(step === 'send' ? 'password' : 'send')}
          >
            {copy.alternate}
          </Button>
        </form>
      </section>
    </main>
  );
}
