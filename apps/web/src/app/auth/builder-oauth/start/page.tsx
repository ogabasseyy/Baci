import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Logo } from '@/components/logo';
import { readIntent } from '../onboarding-intent';
import { readApprovedIntent } from '../read-approved-intent';
import { approveBuilderOnboarding } from './approve-builder-onboarding';
import { continueExistingBuilderAccount } from './continue-existing-builder-account';
import { declineBuilderOnboarding } from './decline-builder-onboarding';
import { resendBuilderOnboardingEmail } from './resend-builder-onboarding-email';
import { verifyBuilderOnboardingEmail } from './verify-builder-onboarding-email';

export const metadata = {
  title: 'Create your Baci store with ChatGPT',
  robots: { index: false, follow: false },
  referrer: 'origin',
} as const;

const fieldClass = 'w-full rounded-md border bg-background px-3 py-2';
const buttonClass =
  'w-full rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground';

type StartProps = {
  searchParams: Promise<{
    intent?: string | string[];
    stage?: string | string[];
    error?: string | string[];
    resent?: string | string[];
  }>;
};

async function BuilderOnboarding({ searchParams }: StartProps) {
  const { intent, stage, error, resent } = await searchParams;
  if (stage === 'verify') {
    if (!(await readApprovedIntent())) notFound();
    return (
      <>
        <h1 className="text-2xl font-semibold">Verify your email</h1>
        <p>
          Enter the six-digit code from Baci. If your email has only a
          verification link, copy and paste the link here.
        </p>
        <form action={verifyBuilderOnboardingEmail} className="space-y-4">
          <label className="block space-y-2">
            <span className="block font-medium">Verification code or link</span>
            <input
              required
              name="code"
              autoComplete="one-time-code"
              type="text"
              spellCheck={false}
              maxLength={2048}
              className={fieldClass}
            />
          </label>
          {error === 'code' && (
            <p role="alert">
              That code or link could not be verified. Check the email from Baci
              and try again.
            </p>
          )}
          {error === 'rate-limit' && (
            <p role="alert">
              Too many verification attempts. Start a new connection from
              ChatGPT in a few minutes.
            </p>
          )}
          <button type="submit" className={buttonClass}>
            Verify email
          </button>
        </form>
        {error === 'delivery' && (
          <p role="alert">
            Baci could not send the email. Try again in a few minutes.
          </p>
        )}
        {resent === '1' && (
          <p role="status">Baci sent a new verification email.</p>
        )}
        <div className="flex flex-wrap gap-4 text-sm">
          <form action={resendBuilderOnboardingEmail}>
            <button type="submit" className="underline">
              Send a new email
            </button>
          </form>
          <form action={declineBuilderOnboarding}>
            <button type="submit" className="underline">
              Cancel setup
            </button>
          </form>
        </div>
      </>
    );
  }

  if (
    error === 'rate-limit' ||
    error === 'delivery' ||
    error === 'connection'
  ) {
    return (
      <>
        <h1 className="text-2xl font-semibold">Setup could not continue</h1>
        <p role="alert">
          {error === 'connection'
            ? 'Start a new connection from ChatGPT to try again.'
            : 'Start a new connection from ChatGPT in a few minutes to try again.'}
        </p>
      </>
    );
  }

  const flow = readIntent(intent);
  if (!flow) notFound();
  return (
    <>
      <h1 className="text-2xl font-semibold">
        Create a private Baci store with ChatGPT
      </h1>
      <p>
        Approve creating a Baci account and a private store for your email. This
        connects ChatGPT to view and edit storefront drafts for that store.
        ChatGPT can renew this connection in the background while it stays
        active.
      </p>
      <form action={approveBuilderOnboarding} className="space-y-4">
        <input type="hidden" name="intent" value={flow.token} />
        <label className="block space-y-2">
          <span className="block font-medium">Email address</span>
          <input
            required
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            className={fieldClass}
          />
        </label>
        <button type="submit" className={buttonClass}>
          Approve and send verification email
        </button>
      </form>
      <div className="flex flex-wrap gap-4 text-sm">
        <form action={continueExistingBuilderAccount}>
          <input type="hidden" name="intent" value={flow.token} />
          <button type="submit" className="underline">
            Use an existing Baci account
          </button>
        </form>
        <form action={declineBuilderOnboarding}>
          <input type="hidden" name="intent" value={flow.token} />
          <button type="submit" className="underline">
            Decline
          </button>
        </form>
      </div>
    </>
  );
}

export default function BuilderOnboardingPage(props: StartProps) {
  return (
    <main id="main-content" className="mx-auto max-w-md space-y-5 px-6 py-16">
      <Logo />
      <Suspense fallback={null}>
        <BuilderOnboarding {...props} />
      </Suspense>
    </main>
  );
}
