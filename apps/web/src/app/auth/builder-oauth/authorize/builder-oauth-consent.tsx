import { notFound, redirect } from 'next/navigation';
import { ConnectionCard } from '@/components/storefront/experience/ConnectionCard';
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
      <ConnectionCard>
        <h1>Baci Storefront Builder reconnect stopped</h1>
        <p>Your existing Baci account permission remains in place.</p>
        <p>
          Contact your Baci pilot operator to remove the existing permission or
          disconnect an existing connection.
        </p>
      </ConnectionCard>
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
      <ConnectionCard>
        <h1>Restart your Baci connection</h1>
        <p role="alert">
          Sign in as the store owner, then return to your app and connect again.
        </p>
      </ConnectionCard>
    );
  }

  // GoTrue can consume an authorization when it recognizes an existing grant.
  // Continue directly to the broker, where store and scope consent is separate.
  if (consent.kind === 'approved') redirect(consent.destination);

  return (
    <ConnectionCard>
      <h1>Link your Baci account?</h1>
      <p>
        Allow Baci Storefront Builder to access your account for private drafts.
      </p>
      <p className="note">
        Next, review your store and the requested permissions.
      </p>
      <form action={decideBuilderOAuthAuthorization}>
        <input type="hidden" name="authorizationId" value={authorizationId} />
        <button type="submit" name="decision" value="approve">
          Link account
        </button>
        <button type="submit" name="decision" value="deny">
          Decline
        </button>
      </form>
    </ConnectionCard>
  );
}
