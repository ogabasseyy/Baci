import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { upstreamAuthorizationId } from '@/schemas/builder-upstream-oauth';
import { decideBuilderOAuthAuthorization } from './actions';
import { AUTHORIZATION_PATH, readBuilderConsent } from './authorization';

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
      <main className="mx-auto max-w-md space-y-6 px-6 py-16">
        <h1 className="text-2xl font-semibold">
          Baci Storefront Builder reconnect stopped
        </h1>
        <p>Your existing Baci account permission remains in place.</p>
        <p>You can return to ChatGPT to restart the reconnect.</p>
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
  const consent = await readBuilderConsent(
    supabase.auth.oauth,
    authorizationId,
    user.id
  );
  if (!consent) notFound();

  const reconnecting = consent.kind === 'approved';
  return (
    <main className="mx-auto max-w-md space-y-6 px-6 py-16">
      <h1 className="text-2xl font-semibold">
        Connect Baci Storefront Builder
      </h1>
      {reconnecting ? (
        <p>
          You already allowed Baci Storefront Builder to access this Baci
          account. If you continue, you’ll confirm which store ChatGPT can
          access and which permissions it can use. Stopping here leaves your
          existing Baci account permission in place.
        </p>
      ) : (
        <p>
          Allow Baci Storefront Builder to link to your signed-in Baci account
          and work on private storefront drafts under your existing account
          permissions. Next, you’ll confirm which store ChatGPT can access and
          which permissions it can use.
        </p>
      )}
      <form action={decideBuilderOAuthAuthorization} className="flex gap-3">
        <input type="hidden" name="authorizationId" value={authorizationId} />
        <button
          type="submit"
          name="decision"
          value="approve"
          className="rounded-md bg-primary px-4 py-2 text-primary-foreground"
        >
          {reconnecting ? 'Continue reconnecting' : 'Allow linked access'}
        </button>
        <button
          type="submit"
          name="decision"
          value="deny"
          className="rounded-md border px-4 py-2"
        >
          {reconnecting ? 'Stop reconnecting' : 'Decline'}
        </button>
      </form>
    </main>
  );
}
