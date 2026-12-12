import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';
import { clearStoredOnboardingEntry } from './web-onboarding-entry';

export function OnboardingAccountShell({
  user,
  busy,
  children,
}: {
  user: { email?: string } | null;
  busy: boolean;
  children: ReactNode;
}) {
  const [signOutState, setSignOutState] = useState<
    'idle' | 'pending' | 'error'
  >('idle');

  async function handleSignOut() {
    setSignOutState('pending');
    try {
      const { error } = await createClient().auth.signOut({ scope: 'local' });
      if (error) throw error;
      clearStoredOnboardingEntry();
      window.location.replace('/login');
    } catch {
      setSignOutState('error');
    }
  }

  if (signOutState === 'pending')
    return <output className="block p-6">Signing out…</output>;
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-7xl flex-col px-3 py-4 sm:px-6 lg:py-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/"
          aria-label="Baci home"
          className="inline-flex items-center"
        >
          <Logo width={88} height={28} priority />
        </Link>
        <div className="min-w-0 text-xs text-muted-foreground">
          {user ? (
            <div className="flex flex-wrap items-center gap-x-3">
              <span className="break-all">
                {user.email ? `Signed in as ${user.email}` : 'Signed in'}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={handleSignOut}
              >
                Sign out
              </Button>
              {signOutState === 'error' && (
                <p role="alert" className="text-destructive">
                  Could not sign out. Please try again.
                </p>
              )}
            </div>
          ) : (
            <span>
              Already have an account?{' '}
              <Link
                href="/login"
                className="font-medium text-primary underline underline-offset-4"
              >
                Sign in
              </Link>
            </span>
          )}
        </div>
      </header>
      {children}
    </div>
  );
}
