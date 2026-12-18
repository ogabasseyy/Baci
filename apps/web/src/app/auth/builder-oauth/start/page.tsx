import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ConnectionCard } from '@/components/storefront/experience/ConnectionCard';
import { directoryClients } from '@/lib/builder-connector/directory-clients';
import { readIntent } from '../onboarding-intent';
import { readApprovedIntent } from '../read-approved-intent';
import { approveBuilderOnboarding } from './approve-builder-onboarding';
import { continueExistingBuilderAccount } from './continue-existing-builder-account';
import { declineBuilderOnboarding } from './decline-builder-onboarding';
import { resendBuilderOnboardingEmail } from './resend-builder-onboarding-email';
import { verifyBuilderOnboardingEmail } from './verify-builder-onboarding-email';

export const metadata = {
  title: 'Connect your Baci store',
  robots: { index: false, follow: false },
  referrer: 'origin',
} as const;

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
        <h1>Verify your email</h1>
        <p>Enter the six-digit code or paste the link from your Baci email.</p>
        <form action={verifyBuilderOnboardingEmail}>
          <label>
            <span>Verification code or link</span>
            <input
              required
              name="code"
              autoComplete="one-time-code"
              type="text"
              spellCheck={false}
              maxLength={2048}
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
              Too many verification attempts. Start a new connection from your
              app in a few minutes.
            </p>
          )}
          <button type="submit" className="primary">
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
        <div className="choices">
          <form action={resendBuilderOnboardingEmail}>
            <button type="submit">Send a new email</button>
          </form>
          <form action={declineBuilderOnboarding}>
            <button type="submit">Cancel setup</button>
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
        <h1>Setup could not continue</h1>
        <p role="alert">
          {error === 'connection'
            ? 'Start a new connection from your app to try again.'
            : 'Start a new connection from your app in a few minutes to try again.'}
        </p>
      </>
    );
  }

  const flow = readIntent(intent);
  if (!flow) notFound();
  return (
    <>
      <h1>Start your store</h1>
      <p>
        We’ll create your Baci account and private store after you verify your
        email.
      </p>
      <p className="note">
        {flow.intent.clientId === 'baci-muse-builder-v1'
          ? 'Muse'
          : (directoryClients().find(
              (client) => client.id === flow.intent.clientId
            )?.name ?? 'ChatGPT')}{' '}
        can view and edit drafts and renew access automatically. You decide when
        to publish in Baci.
      </p>
      <form action={approveBuilderOnboarding}>
        <input type="hidden" name="intent" value={flow.token} />
        <label>
          <span>Email address</span>
          <input
            required
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
          />
        </label>
        <button type="submit" className="primary">
          Approve &amp; send code
        </button>
      </form>
      <div className="choices">
        <form action={continueExistingBuilderAccount}>
          <input type="hidden" name="intent" value={flow.token} />
          <button type="submit">Use an existing Baci account</button>
        </form>
        <form action={declineBuilderOnboarding}>
          <input type="hidden" name="intent" value={flow.token} />
          <button type="submit">Decline</button>
        </form>
      </div>
    </>
  );
}

export default function BuilderOnboardingPage(props: StartProps) {
  return (
    <ConnectionCard>
      <Suspense fallback={null}>
        <BuilderOnboarding {...props} />
      </Suspense>
    </ConnectionCard>
  );
}
