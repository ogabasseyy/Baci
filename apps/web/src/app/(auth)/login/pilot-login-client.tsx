'use client';

import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createClient } from '@/lib/supabase/client';

export function PilotLoginClient({ redirectTo }: { redirectTo: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setSubmitting(true);
    setFailed(false);
    try {
      const { data, error } = await createClient().auth.signInWithPassword({
        email: email.trim(),
        password,
      });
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
          {failed ? (
            <p role="alert">
              Unable to sign in. Check your email and password.
            </p>
          ) : null}
          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </section>
    </main>
  );
}
