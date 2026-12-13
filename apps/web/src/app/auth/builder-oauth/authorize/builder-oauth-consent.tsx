import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { upstreamAuthorizationId } from '@/schemas/builder-upstream-oauth';
import { decideBuilderOAuthAuthorization } from './actions';
import { AUTHORIZATION_PATH } from './authorization';
import { readBuilderConsent } from './read-builder-consent';

export interface BuilderOAuthConsentProps {
  searchParams: Promise<{
    authorization_id?: string | string[];
    cancelled?: string | string[];
  }>;
}

export async function BuilderOAuthConsent({
  searchParams,
}: BuilderOAuthConsentProps) {
  const params = await searchParams;
  if (params.cancelled === '1' && params.authorization_id === undefined) {
    return (
      <main id="main-content" className="mx-auto max-w-md space-y-6 px-6 py-16">
        <h1 className="text-2xl font-semibold">
          Baci Storefront Builder reconnect stopped
        </h1>
        <p>Your existing Baci account permission remains in place.</p>
        <p>
          Contact your Baci pilot operator to remove the existing permission or
          disconnect an existing ChatGPT connection.
        </p>
      </main>
    );
  }
  const parsed = upstreamAuthorizationId.safeParse(params.authorization_id);
  if (!parsed.success) notFound();

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  const authorizationId = parsed.data;

  if (error || !user) {
    const query = new URLSearchParams({ authorization_id: authorizationId });
    const login = new URLSearchParams({
      redirect: `${AUTHORIZATION_PATH}?${query}`,
    });
    redirect(`/login?${login}`);
  }
  const consent = await readBuilderConsent(supabase, authorizationId, user.id);
  if (!consent) {
    // Avoid disclosing which account, enrollment or request check failed.
    return (
      <main id="main-content" className="mx-auto max-w-md space-y-6 px-6 py-16">
        <h1 className="text-2xl font-semibold">Restart your Baci connection</h1>
        <p>
          This request can’t continue with the current session. Return to
          ChatGPT and start a new connection. Make sure you’re signed in to Baci
          with the account that owns your store.
        </p>
        <p>
          If another account is signed in, use a private browser window and sign
          in to ChatGPT and Baci there.
        </p>
      </main>
    );
  }

  // GoTrue can consume an authorization when it recognizes an existing grant.
  // Continue directly to the broker, where store and scope consent is separate.
  if (consent.kind === 'approved') redirect(consent.destination);

  return (
    <main id="main-content" className="mx-auto max-w-md space-y-6 px-6 py-16">
      <h1 className="text-2xl font-semibold">
        Connect Baci Storefront Builder
      </h1>
      <p>
        Allow Baci Storefront Builder to link to your signed-in Baci account and
        work on private storefront drafts under your existing account
        permissions. Next, you’ll confirm which store ChatGPT can access and
        which permissions it can use.
      </p>
      <form action={decideBuilderOAuthAuthorization} className="flex gap-3">
        <input type="hidden" name="authorizationId" value={authorizationId} />
        <button
          type="submit"
          name="decision"
          value="approve"
          className="rounded-md bg-primary px-4 py-2 text-primary-foreground"
        >
          Allow linked access
        </button>
        <button
          type="submit"
          name="decision"
          value="deny"
          className="rounded-md border px-4 py-2"
        >
          Decline
        </button>
      </form>
    </main>
  );
}
