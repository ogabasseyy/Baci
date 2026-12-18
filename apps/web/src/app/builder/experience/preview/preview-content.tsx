import { PilotLoginClient } from '@/app/(auth)/login/pilot-login-client';
import { ConnectionCard } from '@/components/storefront/experience/ConnectionCard';
import { BUILDER_PILOT_MCP_HOST } from '@/lib/builder-connector/resource';
import { createClient } from '@/lib/supabase/server';
import { experiencePreviewPageInput } from '@/schemas/experience-preview';
import { PreviewClient } from './preview-client';
export async function PrivatePreviewContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const ids = experiencePreviewPageInput.safeParse(params);
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  const query = ids.success
    ? `?${new URLSearchParams({ merchant: ids.data.merchant, build: ids.data.build, ...(ids.data.routeId ? { routeId: ids.data.routeId } : {}) }).toString()}`
    : '';
  const redirectTo = `/builder/experience/preview${query}`;
  if (error || !data.user) {
    const signIn = `/login?redirect=${encodeURIComponent(redirectTo)}`;
    if (ids.success && process.env.BUILDER_PRIVATE_PILOT === '1') {
      return (
        <PreviewClient
          merchantId={ids.data.merchant}
          buildId={ids.data.build}
          routeId={ids.data.routeId}
          signInFallback={signIn}
        />
      );
    }
    return (
      <ConnectionCard>
        <h1>Private full-code preview</h1>
        <a
          className="inline-block rounded-xl bg-[#392981] px-6 py-3 font-semibold text-white"
          href={signIn}
        >
          Sign in to Baci
        </a>
      </ConnectionCard>
    );
  }
  if (!ids.success)
    return (
      <ConnectionCard>
        <h1>Private full-code preview</h1>
        <p>Request a fresh private build preview from Baci.</p>
      </ConnectionCard>
    );
  return (
    <PreviewClient
      merchantId={ids.data.merchant}
      buildId={ids.data.build}
      routeId={ids.data.routeId}
      ownerLogin={
        process.env.BUILDER_PRIVATE_PILOT === '1' &&
        process.env.NEXT_PUBLIC_ROOT_DOMAIN === BUILDER_PILOT_MCP_HOST ? (
          <PilotLoginClient redirectTo={redirectTo} />
        ) : undefined
      }
    />
  );
}
